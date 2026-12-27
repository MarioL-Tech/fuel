{ pkgs, fuel }:
let
  # Never include checkout runtime modules: they would mask missing imports
  # in the installed package. The migration and scoring CLIs are source-only.
  helpers = pkgs.lib.fileset.toSource {
    root = ../.;
    fileset = pkgs.lib.fileset.unions [
      ../migrate.py ../check_vision.py ../check_labels.py ../check_plate.py
      ../test_frontend.js ../check_sleep.py
      (pkgs.lib.fileset.fileFilter (file:
        pkgs.lib.hasPrefix "test_" file.name && file.hasExt "py"
      ) ../.)
    ];
  };
in
pkgs.runCommand "fuel-packaged-regressions" {
  nativeBuildInputs = [ pkgs.python3 pkgs.nodejs ];
  PYTHONTZPATH = "${pkgs.tzdata}/share/zoneinfo";
} ''
  export HOME="$TMPDIR/home" FUEL_DATA_DIR="$TMPDIR/data" FUEL_DB_FILE="$TMPDIR/data/test.db"
  mkdir -m 700 "$HOME" "$FUEL_DATA_DIR" suite
  cd suite
  ln -s ${fuel}/share/fuel/* .
  cp ${helpers}/* .
  python3 -B -m unittest discover -p 'test_*.py'
  node --test test_frontend.js
  python3 -B check_sleep.py -v
  touch "$out"
''
