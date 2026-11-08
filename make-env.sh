#!/usr/bin/env bash
# Generate .env for docker-compose. Secrets are created locally and never printed.
# Optional AI settings come from a git-ignored .llm.env next to this script (see .llm.env.example).
set -euo pipefail
cd "$(dirname "$0")"
umask 077
[ -f .llm.env ] && set -a && . ./.llm.env && set +a
LLM_API_KEY="${LLM_API_KEY:-}"
if [ -z "$LLM_API_KEY" ] && [ -n "${LLM_API_KEY_FILE:-}" ]; then LLM_API_KEY="$(cat "${LLM_API_KEY_FILE/#\~/$HOME}")"; fi
# The Karakeep container reaches an endpoint on the host via host.docker.internal.
LLM_FOR_CONTAINER="${LLM_BASE_URL:-}"
LLM_FOR_CONTAINER="${LLM_FOR_CONTAINER/127.0.0.1/host.docker.internal}"
LLM_FOR_CONTAINER="${LLM_FOR_CONTAINER/localhost/host.docker.internal}"
cat > .env <<EOF
KARAKEEP_VERSION=release
NEXTAUTH_URL=http://karakeep.localhost:38917
NEXTAUTH_SECRET=$(openssl rand -base64 36)
MEILI_MASTER_KEY=$(openssl rand -base64 36)

# --- optional AI (any OpenAI-compatible endpoint, from .llm.env) ---
OPENAI_BASE_URL=${LLM_FOR_CONTAINER}
OPENAI_API_KEY=${LLM_API_KEY}
INFERENCE_TEXT_MODEL=${LLM_MODEL:-}
INFERENCE_IMAGE_MODEL=${LLM_MODEL:-}
INFERENCE_CONTEXT_LENGTH=8000
INFERENCE_OUTPUT_SCHEMA=json
INFERENCE_LANG=english
INFERENCE_ENABLE_AUTO_TAGGING=false
INFERENCE_ENABLE_AUTO_SUMMARIZATION=false

# Semantic search off (needs an embedding model).
SEMANTIC_SEARCH_ENABLED=false
EMBEDDING_ENABLE_AUTO_INDEXING=false

# No images: pages behind a login only yield login-page screenshots
CRAWLER_STORE_SCREENSHOT=false
CRAWLER_DOWNLOAD_BANNER_IMAGE=false
EOF
echo "wrote $(pwd)/.env"
