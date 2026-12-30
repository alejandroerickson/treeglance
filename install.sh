#!/bin/sh
# Installs Tree Glance's program on macOS, Linux and WSL:
#
#   curl -fsSL https://github.com/alejandroerickson/treeglance/releases/latest/download/install.sh | sh
#
# It downloads the program for this system from GitHub's release page, checks
# it against the release's checksums, and puts it in a folder for programs. It
# asks for no password and changes nothing else.
#
#   TREEGLANCE_BIN       the folder to put it in. Without it: /usr/local/bin
#                        if this account may write there, else ~/.local/bin
#   TREEGLANCE_VERSION   a release, as v0.1.0. Without it: the newest
#
# INSTALL.md has Windows, the Mac app, and building it yourself.

set -eu

REPOSITORY="alejandroerickson/treeglance"

fail() {
  echo "install.sh: $1" >&2
  exit 1
}

fetch() {
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$1" -o "$2" || fail "could not download $1"
  elif command -v wget >/dev/null 2>&1; then
    wget -q "$1" -O "$2" || fail "could not download $1"
  else
    fail "this needs curl or wget."
  fi
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d ' ' -f 1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d ' ' -f 1
  else
    fail "this needs sha256sum or shasum, to check the download."
  fi
}

# Everything is in a function that the last line calls, so that a download
# that stopped halfway runs nothing.
main() {
  case "$(uname -s)" in
    Darwin) system="macos" ;;
    Linux) system="linux" ;;
    *) fail "this script is for macOS, Linux and WSL. For Windows, see INSTALL.md in the repository." ;;
  esac
  case "$(uname -m)" in
    arm64 | aarch64) chip="arm64" ;;
    x86_64 | amd64) chip="x64" ;;
    *) fail "there is no download for a $(uname -m) computer. INSTALL.md says how to build Tree Glance yourself." ;;
  esac

  name="treeglance-$system-$chip"
  if [ -n "${TREEGLANCE_FROM:-}" ]; then
    # Somewhere else that holds a release's files, to try this script before a release.
    from="$TREEGLANCE_FROM"
  elif [ -n "${TREEGLANCE_VERSION:-}" ]; then
    from="https://github.com/$REPOSITORY/releases/download/$TREEGLANCE_VERSION"
  else
    from="https://github.com/$REPOSITORY/releases/latest/download"
  fi

  folder="$(mktemp -d)"
  trap 'rm -rf "$folder"' EXIT

  fetch "$from/$name.tar.gz" "$folder/$name.tar.gz"
  fetch "$from/checksums.txt" "$folder/checksums.txt"
  wanted="$(awk -v file="$name.tar.gz" '$2 == file { print $1 }' "$folder/checksums.txt")"
  [ -n "$wanted" ] || fail "the release's checksums do not name $name.tar.gz."
  got="$(sha256_of "$folder/$name.tar.gz")"
  [ "$got" = "$wanted" ] || fail "$name.tar.gz is not the file the release names: its checksum is $got, and the release says $wanted."
  tar -xzf "$folder/$name.tar.gz" -C "$folder"

  if [ -n "${TREEGLANCE_BIN:-}" ]; then
    bin="$TREEGLANCE_BIN"
  elif [ -d /usr/local/bin ] && [ -w /usr/local/bin ]; then
    bin="/usr/local/bin"
  else
    bin="$HOME/.local/bin"
  fi
  mkdir -p "$bin"
  # Put beside its place and moved there whole: a Tree Glance that is running keeps the file it started from.
  cp "$folder/$name/treeglance" "$bin/.treeglance.new"
  chmod 0755 "$bin/.treeglance.new"
  mv -f "$bin/.treeglance.new" "$bin/treeglance"

  echo "Installed $("$bin/treeglance" -version) in $bin."
  case ":$PATH:" in
    *":$bin:"*) program="treeglance" ;;
    *)
      program="$bin/treeglance"
      echo
      echo "$bin is not on your PATH. To add it, put this line in your shell's startup file (~/.zshrc or ~/.bashrc):"
      echo "  export PATH=\"$bin:\$PATH\""
      ;;
  esac
  echo
  echo "To keep it running, now and whenever you sign in:"
  echo "  $program service install"
  echo "If it was running already, start the new one in its place:"
  echo "  $program service restart"
}

main "$@"
