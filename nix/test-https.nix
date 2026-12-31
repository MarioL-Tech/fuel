{ self, pkgs }:
let
  fuel = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
  # Loopback-only test fixture. Not a deployment configuration.
  config = pkgs.writeText "fuel-test-nginx.conf" ''
    daemon off;
    pid /run/fuel-edge/nginx.pid;
    error_log stderr crit;
    events {}
    http {
      access_log off;
      # Guest-only completion evidence. No request lines, headers or bodies.
      map $uri $sync_test {
        default 0;
        /api/diary/sync 1;
      }
      log_format delivery '$status $upstream_addr $request_length';
      server {
        access_log /run/fuel-edge/delivery delivery if=$sync_test;
        listen 127.0.0.1:8443 ssl;
        server_name fuel.test;
        ssl_certificate /run/fuel-edge/cert.pem;
        ssl_certificate_key /run/fuel-edge/key.pem;
        allow 127.0.0.1;
        deny all;
        if ($http_host != "fuel.test:8443") { return 403; }
        location / {
          client_max_body_size 1000000;
          client_body_buffer_size 1m;
          proxy_request_buffering on;
          proxy_buffering off;
          proxy_http_version 1.1;
          proxy_set_header Host $http_host;
          proxy_pass http://127.0.0.1:8123;
        }
      }
    }
  '';
in
pkgs.testers.runNixOSTest {
  name = "fuel-https";
  nodes.machine = { lib, ... }: {
    imports = [ self.nixosModules.default ];
    services.fuel = { enable = true; origin = "https://fuel.test:8443"; };
    networking.hosts."127.0.0.1" = [ "fuel.test" ];
    boot.kernelParams = [ "fuel.https_guest=1" ];
    virtualisation.graphics = false;
    virtualisation.vlans = lib.mkForce [ ];
    virtualisation.qemu.networkingOptions = lib.mkForce [ "-nic none" ];
    environment.etc."fuel-https-test.py".source = ./check-https.py;
    environment.etc."fuel-boot-test.py".source = ./check-boot.py;
    systemd.services.fuel-edge = {
      wantedBy = [ "multi-user.target" ];
      serviceConfig = {
        DynamicUser = true;
        RuntimeDirectory = "fuel-edge";
        RuntimeDirectoryMode = "0700";
        WorkingDirectory = "/run/fuel-edge";
        UMask = "0077";
        PrivateTmp = true;
      };
      script = ''
        ${pkgs.openssl}/bin/openssl req -x509 -newkey rsa:2048 -noenc -quiet \
          -days 1 -subj /CN=fuel.test -addext subjectAltName=DNS:fuel.test \
          -keyout key.pem -out cert.pem
        exec ${pkgs.nginx}/bin/nginx -p /run/fuel-edge -e stderr -c ${config}
      '';
    };
  };
  testScript = ''
    machine.wait_for_unit("fuel.service")
    machine.wait_for_unit("fuel-edge.service")
    machine.wait_for_open_port(8123, timeout=30)
    machine.wait_for_open_port(8443, timeout=30)
    print(machine.succeed(
        "${pkgs.python3}/bin/python3 -IB /etc/fuel-https-test.py ${fuel}", timeout=60
    ))
  '';
}
