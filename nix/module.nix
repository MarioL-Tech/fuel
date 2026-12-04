self: { config, lib, pkgs, ... }:
let
  cfg = config.services.fuel;
in {
  options.services.fuel = {
    enable = lib.mkEnableOption "Fuel nutrition tracker";
    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
      defaultText = lib.literalExpression "inputs.fuel.packages.\${pkgs.stdenv.hostPlatform.system}.default";
      description = "Fuel package to run.";
    };
    host = lib.mkOption {
      type = lib.types.str;
      default = "127.0.0.1";
      description = "Address on which Fuel listens. Access must be restricted externally.";
    };
    port = lib.mkOption {
      type = lib.types.port;
      default = 8123;
      description = "TCP port on which Fuel listens.";
    };
  };

  config = lib.mkIf cfg.enable {
    users.users.fuel = {
      isSystemUser = true;
      group = "fuel";
      home = "/var/lib/fuel";
    };
    users.groups.fuel = { };
    systemd.services.fuel = {
      description = "Fuel nutrition tracker";
      wantedBy = [ "multi-user.target" ];
      environment = {
        FUEL_DATA_DIR = "/var/lib/fuel";
        FUEL_HOST = cfg.host;
        FUEL_PORT = toString cfg.port;
      };
      serviceConfig = {
        User = "fuel";
        Group = "fuel";
        StateDirectory = "fuel";
        StateDirectoryMode = "0700";
        UMask = "0077";
        ExecStart = lib.getExe cfg.package;
        Restart = "on-failure";
        NoNewPrivileges = true;
        PrivateTmp = true;
        ProtectSystem = "strict";
        ProtectHome = true;
      };
    };
  };
}
