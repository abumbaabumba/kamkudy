FROM node:22-bookworm-slim

# Instalace unzip (server ho vyžaduje pro import ZIP souborů) a systémových závislostí pro případný Playwright
RUN apt-get update && apt-get install -y unzip \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Nejprve instalujeme balíčky, což usnadní Docker caching
COPY package*.json ./
RUN npm install

# Pokusíme se naistalovat Playwright prohlížeče (pokud je uveden v package.json)
# Pokud to projde, super. Pokud to selže kvůli architektuře (ARM64), aspoň zbytek appky spadne až když ho reálně zavoláš
RUN npx playwright install --with-deps || true

# Budoucí nakopírování zbytků souborů
COPY . .

# Budeme poslouchat na portu 3456
EXPOSE 3456

# Pro "Vibe Coding" použijeme node --watch (automaticky restartuje server po uložení)
CMD ["node", "--watch", "server.mjs"]
