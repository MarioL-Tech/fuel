self: { config, lib, pkgs, ... }:
let
  cfg = config.services.fuel;
  # Keep in sync with vision.check_model. This checks syntax, not locality.
  validModel = model:
    builtins.match "[a-zA-Z0-9][a-zA-Z0-9._-]{0,80}(:[a-zA-Z0-9._-]{1,60})?" model != null &&
    !(lib.hasInfix "cloud" (lib.toLower model));
  validLoopback = host:
    host == "localhost" || host == "::1" ||
    (let octets = lib.splitString "." host; in
      builtins.length octets == 4 && builtins.head octets == "127" &&
      builtins.all (n: builtins.match "(0|[1-9][0-9]{0,2})" n != null &&
        builtins.fromJSON n <= 255) octets);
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
    visionModel = lib.mkOption {
      type = lib.types.nullOr (lib.types.addCheck lib.types.str validModel);
      default = null;
      description = "Installed local Ollama model name with optional tag (no URL, path or cloud designation). Use null to disable. Requires a separate offline-only service on 127.0.0.1:11434.";
    };
    catalogUpdates = lib.mkEnableOption "monthly Austrian product refresh from the worldwide Open Food Facts export";
    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
      defaultText = lib.literalExpression "inputs.fuel.packages.\${pkgs.stdenv.hostPlatform.system}.default";
      description = "Fuel package to run.";
    };
    host = lib.mkOption {
      type = lib.types.addCheck lib.types.str validLoopback;
      default = "127.0.0.1";
      description = "Loopback only: canonical 127.x.x.x, ::1 or localhost. Remote access needs a separate HTTPS proxy.";
    };
    port = lib.mkOption {
      type = lib.types.ints.between 1 65535;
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
    users.users.fuel-catalog = lib.mkIf cfg.catalogUpdates {
      isSystemUser = true;
      group = "fuel-catalog";
    };
    users.groups.fuel-catalog = lib.mkIf cfg.catalogUpdates { };
    systemd.timers.fuel-catalog = lib.mkIf cfg.catalogUpdates {
      wantedBy = [ "timers.target" ];
      timerConfig = {
        OnCalendar = "monthly";
        Persistent = true;
        RandomizedDelaySec = "6h";
      };
    };
    systemd.services.fuel-catalog = lib.mkIf cfg.catalogUpdates {
      description = "Refresh public Austrian Fuel products";
      after = [ "network-online.target" ];
      wants = [ "network-online.target" ];
      serviceConfig = {
        Type = "oneshot";
        User = "fuel-catalog";
        Group = "fuel-catalog";
        StateDirectory = "fuel-catalog";
        StateDirectoryMode = "0755";
        UMask = "0077";
        ExecStart = "${cfg.package}/bin/fuel-update-catalog /var/lib/fuel-catalog";
        TimeoutStartSec = "45min";
        MemoryMax = "768M";
        Nice = 15;
        NoNewPrivileges = true;
        PrivateTmp = true;
        ProtectSystem = "strict";
        ProtectHome = true;
        InaccessiblePaths = [ "-/var/lib/fuel" ];
      };
    };
    systemd.services.fuel = {
      description = "Fuel nutrition tracker";
      wantedBy = [ "multi-user.target" ];
      environment = {
        FUEL_DATA_DIR = "/var/lib/fuel";
        FUEL_HOST = cfg.host;
        FUEL_PORT = toString cfg.port;
        FUEL_BACKUP_KEEP = toString cfg.backupKeep;
      } // lib.optionalAttrs cfg.catalogUpdates { FUEL_CATALOG_DIR = "/var/lib/fuel-catalog"; }
        // lib.optionalAttrs (cfg.visionModel != null) { FUEL_VISION_MODEL = cfg.visionModel; };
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
