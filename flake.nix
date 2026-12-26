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
      });
      nixosModules.default = import ./nix/module.nix self;
      checks = forAllSystems (pkgs: {
        package = pkgs.runCommand "fuel-package-check" { } ''
          ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/bin/fuel --help > /dev/null
          ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/bin/fuel-update-catalog --help > /dev/null
          test -f ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/share/fuel/nutrition-overlay.html
          test -f ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/share/fuel/static/sw.js
          test -s ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/share/fuel/static/workspace.css
          test -s ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/share/fuel/static/foods.json
          test -s ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/share/fuel/static/austria.json
          test -s ${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/share/fuel/products.py
          touch "$out"
        '';
        module = import ./nix/test-module.nix { inherit self nixpkgs pkgs; };
      });
    };
}
