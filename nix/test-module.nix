{ self, nixpkgs, pkgs }:
let
  system = pkgs.stdenv.hostPlatform.system;
  evaluate = module: nixpkgs.lib.nixosSystem {
    inherit system;
    modules = [ self.nixosModules.default module ];
  };
  disabled = (evaluate { }).config;
  enabled = (evaluate { services.fuel.enable = true; }).config;
  custom = (evaluate { services.fuel = { enable = true; host = "127.0.0.2"; port = 9000; }; }).config;
  service = enabled.systemd.services.fuel;
in
assert !(disabled.systemd.services ? fuel);
assert !(disabled.users.users ? fuel);
assert service.environment.FUEL_DATA_DIR == "/var/lib/fuel";
assert service.environment.FUEL_HOST == "127.0.0.1";
assert service.environment.FUEL_PORT == "8123";
assert service.serviceConfig.User == "fuel";
assert service.serviceConfig.StateDirectoryMode == "0700";
assert enabled.networking.firewall.allowedTCPPorts == disabled.networking.firewall.allowedTCPPorts;
assert custom.systemd.services.fuel.environment.FUEL_HOST == "127.0.0.2";
assert custom.systemd.services.fuel.environment.FUEL_PORT == "9000";
pkgs.runCommand "fuel-module-evaluation" { } "touch $out"
