self: { config, lib, pkgs, ... }:
let
  cfg = config.services.fuel;
  # Deliberately restrict this option to canonical DNS names and IPv4. The
  # backend also accepts canonical IPv6, but Nix cannot reliably parse it here.
  validOrigin = origin:
    let
      match = builtins.match "https://([^:]+)(:([1-9][0-9]*))?" origin;
      host = if match == null then "" else builtins.elemAt match 0;
      port = if match == null then null else builtins.elemAt match 2;
      labels = lib.splitString "." host;
      numeric = builtins.match "[0-9.]+" host != null;
      validLabel = label: builtins.stringLength label <= 63 &&
        builtins.match "[a-z0-9]([-a-z0-9]*[a-z0-9])?" label != null;
      validOctet = octet: builtins.stringLength octet <= 3 &&
        builtins.match "(0|[1-9][0-9]*)" octet != null && builtins.fromJSON octet <= 255;
      validHost = builtins.stringLength host <= 253 &&
        (if numeric then builtins.length labels == 4 && builtins.all validOctet labels
         else builtins.all validLabel labels);
    in match != null && validHost && (port == null ||
      (builtins.stringLength port <= 5 && builtins.fromJSON port <= 65535 && port != "443"));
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
    backupKeep = lib.mkOption {
      type = lib.types.ints.between 0 365;
      default = 7;
      description = "Daily nutrition snapshots to retain next to the database. Zero disables scheduling.";
    };
    origin = lib.mkOption {
      type = lib.types.nullOr (lib.types.addCheck lib.types.str validOrigin);
      default = null;
      example = "https://fuel.example.com";
      description = ''
        Public HTTPS origin when behind a reverse proxy, without a path or
        trailing slash. Use a canonical lowercase DNS name or IPv4 address;
        IPv6 is not supported by this option. Omit the default port 443, as
        browsers do. This does not configure a proxy or open firewall ports.
      '';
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
        FUEL_BACKUP_KEEP = toString cfg.backupKeep;
      };
      serviceConfig = {
        User = "fuel";
        Group = "fuel";
        StateDirectory = "fuel";
        StateDirectoryMode = "0700";
        UMask = "0077";
        ExecStart = lib.getExe cfg.package
          + lib.optionalString (cfg.origin != null) " --origin ${lib.escapeShellArg cfg.origin}";
        Restart = "on-failure";
        NoNewPrivileges = true;
        PrivateTmp = true;
        ProtectSystem = "strict";
        ProtectHome = true;
      };
    };
  };
}
