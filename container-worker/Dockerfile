FROM node:22-alpine

# Update Alpine packages to patch known vulnerabilities
RUN apk upgrade --no-cache

# Build tools needed for npm install (native addons) and shell commands
RUN apk add --no-cache bash git curl python3 make g++

WORKDIR /workspace

# Install the control agent
COPY agent/ /agent/
RUN cd /agent && npm install --production

# ── Pre-warm npm cache for common React / Vite packages ──────────────────────
# npm caches downloaded tarballs in /root/.npm. When user projects run
# `npm install` at runtime, npm will hit this cache instead of the network,
# cutting install time and peak memory usage significantly.
RUN mkdir -p /tmp/npm-prewarm && \
    echo '{ \
      "dependencies": { \
        "react": "^18.3.0", \
        "react-dom": "^18.3.0", \
        "react-router-dom": "^6.26.0", \
        "vite": "^6.0.0", \
        "@vitejs/plugin-react": "^4.0.0", \
        "typescript": "^5.0.0", \
        "@types/react": "^18.3.0", \
        "@types/react-dom": "^18.3.0", \
        "tailwindcss": "^3.4.0", \
        "autoprefixer": "^10.4.20", \
        "postcss": "8.4.49", \
        "clsx": "^2.0.0", \
        "lucide-react": "^0.344.0", \
        "framer-motion": "^11.0.0", \
        "zustand": "^4.5.0", \
        "axios": "^1.7.0", \
        "zod": "^3.23.0", \
        "date-fns": "^3.6.0", \
        "class-variance-authority": "^0.7.0", \
        "tailwind-merge": "^2.3.0", \
        "@radix-ui/react-dialog": "^1.1.0", \
        "@radix-ui/react-dropdown-menu": "^2.1.0", \
        "@radix-ui/react-slot": "^1.1.0", \
        "@radix-ui/react-tooltip": "^1.1.0", \
        "@radix-ui/react-tabs": "^1.1.0", \
        "@tanstack/react-query": "^5.40.0", \
        "react-hook-form": "^7.52.0", \
        "@hookform/resolvers": "^3.6.0" \
      } \
    }' > /tmp/npm-prewarm/package.json && \
    cd /tmp/npm-prewarm && \
    npm install --prefer-offline --no-audit --no-fund && \
    rm -rf /tmp/npm-prewarm
# ─────────────────────────────────────────────────────────────────────────────

# Expose agent port and dev-server port
EXPOSE 8787
EXPOSE 3000

CMD ["node", "/agent/server.mjs"]
