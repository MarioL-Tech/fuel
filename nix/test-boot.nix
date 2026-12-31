{ self, pkgs }:
let
  fuel = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
in
pkgs.testers.runNixOSTest {
  name = "fuel-service-boot";
  nodes.machine = { lib, ... }: {
    imports = [ self.nixosModules.default ];
    services.fuel.enable = true;
    boot.kernelParams = [ "fuel.test_guest=1" ];
    virtualisation.graphics = false;
    virtualisation.vlans = lib.mkForce [ ];
    virtualisation.qemu.networkingOptions = lib.mkForce [ "-nic none" ];
    environment.etc."fuel-boot-test.py".source = ./check-boot.py;
  };
  testScript = ''
    machine.wait_for_unit("fuel.service")
    machine.wait_for_open_port(8123)
    print(machine.succeed(
        "${pkgs.python3}/bin/python3 -IB /etc/fuel-boot-test.py ${fuel}", timeout=90
    ))
  '';
}
