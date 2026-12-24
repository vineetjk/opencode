#!/bin/sh
# Builds the RockyCode .deb for Ubuntu and Debian from a compiled Linux binary.
#
# Usage: sh build-deb.sh <path to rockycode binary> <version> <output folder> [arch] [rockycode-setup binary]
#          [rockycode-desktop binary]
#   sh build-deb.sh packages/cli/dist/cli-linux-x64/bin/rockycode 2.6.1-private.1 out amd64 rockycode-setup rockycode-desktop
#
# Installs:
#   /usr/bin/rockycode                                   the program
#   /usr/share/rockycode/config-templates/               the config templates and the deployment guide
#   /usr/share/doc/rockycode/copyright
#   /usr/bin/rockycode-setup + an app menu entry          the setup and settings window, when its binary is given
#   /usr/bin/rockycode-desktop + an app menu entry        the chat app, when its binary is given
# Install with `sudo apt install ./rockycode_<version>_amd64.deb`; remove with `sudo apt remove rockycode`.
set -eu

binary=${1:?usage: build-deb.sh <binary> <version> <output folder> [arch]}
version=${2:?usage: build-deb.sh <binary> <version> <output folder> [arch]}
out=${3:?usage: build-deb.sh <binary> <version> <output folder> [arch]}
arch=${4:-amd64}
setup_app=${5:-}
desktop_app=${6:-}
here=$(cd "$(dirname "$0")" && pwd)
templates="$here/.."
# Debian versions can't contain "-private."; "+" keeps 2.4.6+private.7 sorting after 2.4.6 and before 2.4.7.
deb_version=$(printf '%s' "${version#v}" | sed 's/-/+/')

root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
chmod 755 "$root"

install -Dm755 "$binary" "$root/usr/bin/rockycode"
install -Dm644 "$templates/rockycode.jsonc" "$root/usr/share/rockycode/config-templates/rockycode.jsonc"
install -Dm644 "$templates/managed-rockycode.json" "$root/usr/share/rockycode/config-templates/managed-rockycode.json"
install -Dm644 "$templates/README.md" "$root/usr/share/rockycode/config-templates/README.md"
install -d "$root/usr/share/doc/rockycode"
cat > "$root/usr/share/doc/rockycode/copyright" <<COPYRIGHT
Format: https://www.debian.org/doc/packaging-manuals/copyright-format/1.0/
Upstream-Name: RockyCode, a private build of OpenCode

Files: *
License: MIT
COPYRIGHT

recommends=""
if [ -n "$setup_app" ]; then
  install -Dm755 "$setup_app" "$root/usr/bin/rockycode-setup"
  install -Dm644 "$here/../../../packages/rockycode-setup/assets/icon-256.png" \
    "$root/usr/share/icons/hicolor/256x256/apps/rockycode.png"
  install -d "$root/usr/share/applications"
  cat > "$root/usr/share/applications/rockycode-setup.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=RockyCode Setup
Comment=Set up RockyCode and change its settings
Exec=rockycode-setup
Icon=rockycode
Terminal=false
Categories=Development;Settings;
StartupWMClass=rockycode-setup
DESKTOP
  # The window needs a desktop session; the rockycode command itself does not.
  recommends="Recommends: libxkbcommon0, libxkbcommon-x11-0, libgl1, libegl1, libwayland-client0
"
fi

if [ -n "$desktop_app" ]; then
  install -Dm755 "$desktop_app" "$root/usr/bin/rockycode-desktop"
  install -Dm644 "$here/../../../packages/rockycode-setup/assets/icon-256.png" \
    "$root/usr/share/icons/hicolor/256x256/apps/rockycode.png"
  install -d "$root/usr/share/applications"
  cat > "$root/usr/share/applications/rockycode-desktop.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=RockyCode
Comment=Chat with RockyCode in a project folder
Exec=rockycode-desktop
Icon=rockycode
Terminal=false
Categories=Development;
StartupWMClass=rockycode-desktop
DESKTOP
  recommends="Recommends: libxkbcommon0, libxkbcommon-x11-0, libgl1, libegl1, libwayland-client0, libvulkan1, libfontconfig1
"
fi

size=$(du -sk "$root/usr" | cut -f1)
install -d "$root/DEBIAN"
cat > "$root/DEBIAN/control" <<CONTROL
Package: rockycode
Version: $deb_version
Architecture: $arch
Maintainer: RockyCode private build <private-build@localhost>
Installed-Size: $size
Depends: libc6 (>= 2.27)
${recommends}Section: devel
Priority: optional
Description: AI coding agent that runs on your company's own models
 RockyCode is a private build of OpenCode: no telemetry, no self-update, and
 outbound connections limited to private networks. Run "rockycode setup" to
 add your model endpoints, then "rockycode" in a project folder.
CONTROL

mkdir -p "$out"
file="$out/rockycode_${deb_version}_${arch}.deb"
dpkg-deb --root-owner-group -Zxz --build "$root" "$file" > /dev/null
echo "$file"
