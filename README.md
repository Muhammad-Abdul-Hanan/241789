# Lucid (CS-301L) - Roll number 241789

## 1. Requirements
Node.js 22.12+ (22 series) or 24, npm. Docker with Compose v2 for the network profile.

## 2. Local setup (Bash or PowerShell)
```
npm ci
npm run check
npm run build
npm test
npm start
```
Open http://127.0.0.1:3000/ in three separate browser profiles.

| Account | Local password |
|---|---|
| keeper | keeper-local |
| iris | iris-local |
| echo | echo-local |

Build before using any script in scripts/.

## 3. Reproduce the demonstrations
Start the server, then use a second terminal.

**Rehearsal 1 (Lantern Canal)**
```
node scripts/field.cjs data/canal.json bridge
node scripts/replay.cjs exports/bridge.json
```
**Rehearsal 2 (Tidal):** stop the server. Bash:
```
ATLAS_FILE=data/tidal.json DB_FILE=tidal.sqlite npm start
```
PowerShell:
```
$env:ATLAS_FILE="data/tidal.json"; $env:DB_FILE="tidal.sqlite"; npm start
```
Then in the second terminal: `node scripts/field.cjs data/tide.json stair`

**Policy comparison**
```
node scripts/lab.cjs data/lantern.json silent catalogue
node scripts/lab.cjs data/lantern.json silent keeper
node scripts/lab.cjs data/lantern.json iris lottery
```
**Certificate check and rejection** (Windows PowerShell 5 writes UTF-16 with `>`, so use the files in evidence/):
```
node scripts/checker.cjs data/lantern.json evidence/lantern-iris.json
node scripts/checker.cjs data/lantern.json evidence/altered-certificate-rejected-input.json
```
**Paired observation experiment:** `node --test tests/part_b.test.cjs`

**Disputed transaction and interpretation recovery:** `node --test tests/part_c.test.cjs`

## 4. Network profile (requires Docker)
```
node scripts/setup.cjs
docker build -t lucid:local .
docker compose up --no-build -d --wait
docker compose ps
```
App http://127.0.0.1:8080/, Grafana http://127.0.0.1:3100/, Prometheus http://127.0.0.1:9090/. Passwords are in the generated .env. Stop with `docker compose down`.

## 5. Status
See REQUIREMENTS.md and docs/REPORT.md for what is done, partial and not done.
