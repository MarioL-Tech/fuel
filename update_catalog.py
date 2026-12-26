"""Fetch only the public OFF export. Never open Fuel's diary or authentication files."""
from contextlib import closing
from email.utils import formatdate, parsedate_to_datetime
import argparse
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import tempfile
import time

import build_austria
import products

HOST = "openfoodfacts-ds.s3.eu-west-3.amazonaws.com"
EXPORT = "/en.openfoodfacts.org.products.csv.gz"
MAX_DOWNLOAD = 3_000_000_000


def publish(directory, response, previous):
    if response.status == 304:
        return None
    if response.status != 200:
        raise ValueError(f"export HTTP status {response.status}")
    released = int(parsedate_to_datetime(response.getheader("Last-Modified")).timestamp())
    if released <= previous[2] or released > time.time() + 300:
        raise ValueError("unexpected export date")
    size = int(response.getheader("Content-Length"))
    if not 0 < size <= MAX_DOWNLOAD:
        raise ValueError("unexpected export size")
    with tempfile.TemporaryDirectory(dir=directory) as work:
        source = Path(work) / "export.tsv.gz"
        with source.open("xb") as file:
            remaining = size
            while remaining:
                chunk = response.read(min(remaining, 1024 * 1024))
                if not chunk:
                    raise ValueError("incomplete export")
                file.write(chunk)
                remaining -= len(chunk)
        rows = build_austria.extract(source)
        # Reject unexpected drops even when the transport and gzip are valid.
        old = previous[1]
        if (len(rows.keys() & old.keys()) < 0.9 * len(old) or len(rows) > 2 * len(old)
                or any(sum(store in r["stores"] for r in rows.values()) <
                       0.8 * sum(store in r["stores"] for r in old.values())
                       for store in set(build_austria.STORES.values()))):
            raise ValueError("unexpected product or retailer coverage change")
        output = Path(work) / products.CATALOG
        metadata = {"source": "Open Food Facts contributors", "license": "ODbL-1.0", "released": released,
                    "digest": hashlib.sha256(products.encode_market(rows)).hexdigest(), "products": rows}
        with output.open("xb") as file:
            file.write(products.encode_market(metadata))
            file.flush()
            os.fchmod(file.fileno(), 0o644)
            os.fsync(file.fileno())
        if products.snapshot(output)[1] != rows:
            raise ValueError("catalog round trip failed")
        os.replace(output, directory / products.CATALOG)
        return len(rows)


def refresh(directory):
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError("provide a dedicated catalog directory")
    info = directory.stat()
    if info.st_uid != os.geteuid() or info.st_mode & 0o022:
        raise ValueError("directory must belong to updater and not be writable by others")
    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        target = directory / products.CATALOG
        if target.is_symlink():
            raise ValueError("refusing symlink target")
        previous = products.snapshot(target) if target.exists() else products.snapshot()
        with closing(http.client.HTTPSConnection(HOST, timeout=60)) as conn:
            conn.request("GET", EXPORT, headers={
                "User-Agent": "Fuel/0.2 (https://github.com/MarioL-Tech/fuel)",
                "If-Modified-Since": formatdate(previous[2], usegmt=True),
            })
            count = publish(directory, conn.getresponse(), previous)
        os.fsync(fd)
        return count
    finally:
        os.close(fd)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    count = refresh(args.directory)
    print(f"Published {count} products" if count else "Catalog up to date")
