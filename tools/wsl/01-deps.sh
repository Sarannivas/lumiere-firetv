#!/usr/bin/env bash
# Installs the host packages the Vega SDK needs (per Amazon's install guide), plus Node 22.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

sudo apt-get update -y
sudo apt-get install -y curl jq build-essential lz4 git unzip zip xz-utils file cmake python3 ca-certificates gnupg software-properties-common watchman || \
  sudo apt-get install -y curl jq build-essential lz4 git unzip zip xz-utils file cmake python3 ca-certificates gnupg software-properties-common

# Python 3.8 dev libraries are only used for native crash symbolication; don't fail the setup without them.
sudo add-apt-repository -y ppa:deadsnakes/ppa && sudo apt-get update -y && sudo apt-get install -y libpython3.8-dev || echo "WARN: libpython3.8-dev not installed"

if ! command -v node >/dev/null || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

echo "--- versions ---"
node -v; npm -v; jq --version; gcc --version | head -1; cmake --version | head -1
command -v watchman && watchman --version || echo "WARN: watchman missing"
dpkg -l | grep -q libpython3.8-dev && echo "libpython3.8-dev ok" || echo "libpython3.8-dev missing"
