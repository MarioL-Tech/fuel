{ stdenvNoCC, python3, makeWrapper, tzdata, lib }:
stdenvNoCC.mkDerivation {
  pname = "fuel";
  version = "0-unstable";
  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [ ../server.py ../db.py ../generic_foods.py ../nutrition-overlay.html ../static ];
  };
  nativeBuildInputs = [ makeWrapper ];
  dontBuild = true;
  installPhase = ''
    runHook preInstall
    mkdir -p "$out/share/fuel" "$out/bin"
    cp server.py db.py generic_foods.py nutrition-overlay.html "$out/share/fuel/"
    cp -r static "$out/share/fuel/static"
    makeWrapper ${python3}/bin/python3 "$out/bin/fuel" \
      --add-flags "$out/share/fuel/server.py" \
      --set-default TZDIR ${tzdata}/share/zoneinfo
    runHook postInstall
  '';
  meta.mainProgram = "fuel";
}
