#!/bin/bash

# Load PORT from .env if it exists, otherwise default to 3010
if [ -f .env ]; then
  # export variables from .env
  export $(grep -v '^#' .env | xargs)
fi

PORT=${PORT:-3010}

echo "=========================================================="
echo "Exposing local server on port $PORT using Cloudflare Tunnel..."
echo "=========================================================="
echo ""

# Start cloudflared quick tunnel
cloudflared tunnel --url "http://localhost:$PORT"
