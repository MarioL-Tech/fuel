{
  description = "Fuel nutrition tracker and NixOS service";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in {
      packages = forAllSystems (pkgs: {
        default = pkgs.callPackage ./nix/package.nix { };
      } // nixpkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isx86_64 {
        # Opt in separately: ordinary checks don't require KVM or a guest OS.
        service-vm-test = import ./nix/test-boot.nix { inherit self pkgs; };
        https-vm-test = import ./nix/test-https.nix { inherit self pkgs; };
      });
      nixosModules.default = import ./nix/module.nix self;
      checks = forAllSystems (pkgs: {
        regressions = import ./nix/test-package.nix {
          inherit pkgs;
          fuel = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
        };
        package = pkgs.runCommand "fuel-package-check" { } ''
          ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/bin/fuel --help > /dev/null
          ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/bin/fuel-update-catalog --help > /dev/null
          test -f ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/share/fuel/nutrition-overlay.html
          test -f ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/share/fuel/static/sw.js
          test -s ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/share/fuel/static/workspace.css
          test -s ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/share/fuel/static/foods.json
          test -s ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/share/fuel/static/austria.json
          test -s ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/share/fuel/products.py
          cd ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/share/fuel
          ${pkgs.python3}/bin/python3 -IB - <<'PY'
          import re
          from pathlib import Path
          shell = Path("static/sw.js").read_text().split("const APP_SHELL = [", 1)[1].split("];", 1)[0]
          urls = set(re.findall(r"'(/[^']+)'", shell))
          document = Path("nutrition-overlay.html").read_text()
          scripts = set(re.findall(r'<script src="([^"]+)"', document))
          assert scripts and scripts <= urls, scripts - urls
          assert {"/nutrition-overlay.html", "/manifest.webmanifest", "/static/workspace.css"} <= urls
          for url in urls:
              assert url.startswith("/static/") or url in ("/nutrition-overlay.html", "/manifest.webmanifest"), url
              file = Path("static/manifest.webmanifest" if url == "/manifest.webmanifest" else url[1:])
              assert file.is_file() and file.stat().st_size, url
          PY
          touch "$out"
        '';
        module = import ./nix/test-module.nix { inherit self nixpkgs pkgs; };
      });
    };
}
