{ stdenvNoCC, python3, makeWrapper, tzdata, lib }:
stdenvNoCC.mkDerivation {
  pname = "fuel";
  version = "0.1";
  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [ ../server.py ../vision.py ../fuel_json.py ../fuel_auth.py ../db.py ../products.py ../build_austria.py ../update_catalog.py ../backups.py ../generic_foods.py ../provider_credentials.py ../nutrition-overlay.html ../static
      ../mcp_auth.py ../mcp_local.py ../mcp_tools.py ../mcp_protocol.py ../mcp_foods.py ../mcp_changes.py
      ../mcp_patterns.py ];
  };
  nativeBuildInputs = [ makeWrapper ];
  dontBuild = true;
  installPhase = ''
    runHook preInstall
    mkdir -p "$out/share/fuel" "$out/bin"
    cp server.py vision.py fuel_json.py fuel_auth.py db.py products.py build_austria.py update_catalog.py backups.py generic_foods.py provider_credentials.py nutrition-overlay.html "$out/share/fuel/"
    cp -r static "$out/share/fuel/static"
    cp mcp_*.py "$out/share/fuel/"
    makeWrapper ${python3}/bin/python3 "$out/bin/fuel-mcp" \
      --add-flags "$out/share/fuel/mcp_local.py"
    makeWrapper ${python3}/bin/python3 "$out/bin/fuel-update-catalog" \
      --add-flags "$out/share/fuel/update_catalog.py"
    makeWrapper ${python3}/bin/python3 "$out/bin/fuel" \
      --add-flags "$out/share/fuel/server.py" \
      --set-default TZDIR ${tzdata}/share/zoneinfo
    runHook postInstall
  '';
  meta.mainProgram = "fuel";
}
