{ self, nixpkgs, pkgs }:
let
  system = pkgs.stdenv.hostPlatform.system;
  lib = nixpkgs.lib;
  evaluate = module: nixpkgs.lib.nixosSystem {
    inherit system;
    modules = [ self.nixosModules.default { services.fuel.package = pkgs.hello; } module ];
  };
  disabled = (evaluate { }).config;
  enabled = (evaluate { services.fuel.enable = true; }).config;
  vision = (evaluate { services.fuel = { enable = true; visionModel = "fixture:1"; }; }).config;
  custom = (evaluate { services.fuel = { enable = true; host = "127.0.0.2"; port = 9000; backupKeep = 0; catalogUpdates = true; }; }).config;
  proxied = (evaluate { services.fuel = { enable = true; origin = "https://fuel.example.com:8443"; }; }).config;
  valid = origin: (builtins.tryEval ((evaluate { services.fuel.origin = origin; }).config.services.fuel.origin)).success;
  validHost = host: (builtins.tryEval ((evaluate { services.fuel.host = host; }).config.services.fuel.host)).success;
  validModel = model: (builtins.tryEval ((evaluate { services.fuel.visionModel = model; }).config.services.fuel.visionModel)).success;
  service = enabled.systemd.services.fuel;
  repeat = count: text: lib.concatStrings (lib.replicate count text);
  label63 = repeat 63 "a";
  host253 = lib.concatStringsSep "." [ label63 label63 label63 (repeat 61 "a") ];
in
assert !(disabled.systemd.services ? fuel);
assert !(disabled.users.users ? fuel);
assert service.environment.FUEL_DATA_DIR == "/var/lib/fuel";
assert service.environment.FUEL_HOST == "127.0.0.1";
assert builtins.all validHost [ "127.0.0.1" "127.255.255.255" "localhost" "::1" ];
assert builtins.all (host: !(validHost host)) [
  "0.0.0.0" "::" "192.168.1.1" "localhost.example" "127.1" "127.0.0.256" "127.0.0.01"
];
assert !(builtins.tryEval ((evaluate { services.fuel.port = 0; }).config.services.fuel.port)).success;
assert service.environment.FUEL_PORT == "8123";
assert service.environment.FUEL_BACKUP_KEEP == "7";
assert !(service.environment ? FUEL_VISION_MODEL);
assert vision.systemd.services.fuel.environment.FUEL_VISION_MODEL == "fixture:1";
assert builtins.all validModel [ null "Model_1.2-a" "0" "${repeat 81 "a"}:${repeat 60 "b"}" ];
assert builtins.all (model: !(validModel model)) [
  "" "fixture:CloUD" "cloud-model" "a/b" "https://example.test" "bad name" "-bad"
  "model:" "model:a:b" (repeat 82 "a") "model:${repeat 61 "b"}"
];
assert !(enabled.systemd.timers ? fuel-catalog);
assert !(service.environment ? FUEL_CATALOG_DIR);
assert custom.systemd.services.fuel.environment.FUEL_CATALOG_DIR == "/var/lib/fuel-catalog";
assert custom.systemd.timers.fuel-catalog.timerConfig.OnCalendar == "monthly";
assert custom.systemd.services.fuel-catalog.serviceConfig.User == "fuel-catalog";
assert custom.systemd.services.fuel-catalog.serviceConfig.ExecStart == "${pkgs.hello}/bin/fuel-update-catalog /var/lib/fuel-catalog";
assert custom.systemd.services.fuel.environment.FUEL_BACKUP_KEEP == "0";
assert enabled.services.fuel.origin == null;
assert service.serviceConfig.ExecStart == lib.getExe enabled.services.fuel.package;
assert proxied.systemd.services.fuel.serviceConfig.ExecStart == "${lib.getExe proxied.services.fuel.package} --origin https://fuel.example.com:8443";
assert valid "https://fuel.example.com";
assert valid "https://fuel.example.com:8443";
assert !(valid "https://fuel.example.com:443");
assert !(valid "http://fuel.example.com");
assert !(valid "https://fuel.example.com/");
assert !(valid "https://fuel.example.com:65536");
assert !(valid "https://fuel.example.com:0443");
assert !(valid "https://fuel.example.com?query");
assert !(valid "https://fuel.example.com#fragment");
assert !(valid "https://[::1]:8443");
assert !(valid "https://[::1]:443");
assert !(valid "https://[:::]");
assert valid "https://127.0.0.1";
assert valid "https://255.255.255.255:8443";
assert !(valid "https://256.1.1.1");
assert !(valid "https://01.2.3.4");
assert !(valid "https://1.2.3");
assert !(valid "https://1234");
assert !(valid "https://1.2.3.4.5");
assert valid "https://${label63}.example";
assert !(valid "https://${repeat 64 "a"}.example");
assert valid "https://${host253}";
assert !(valid "https://a.${host253}");
assert !(valid "https://Example.com");
assert !(valid "https://-invalid.example");
assert !(valid "https://invalid-.example");
assert !(valid "https://example..com");
assert !(valid "https://user@fuel.example.com");
assert service.serviceConfig.User == "fuel";
assert service.serviceConfig.StateDirectoryMode == "0700";
assert enabled.networking.firewall.allowedTCPPorts == disabled.networking.firewall.allowedTCPPorts;
assert custom.systemd.services.fuel.environment.FUEL_HOST == "127.0.0.2";
assert custom.systemd.services.fuel.environment.FUEL_PORT == "9000";
pkgs.runCommand "fuel-module-evaluation" { } "touch $out"
