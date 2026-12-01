#!/usr/bin/env bash
set -euo pipefail
root="$(mktemp -d)"
trap 'rm -rf "$root"' EXIT
# Restringir antes do download. O conversor valida novamente a origem.
case "$RADAR_KIND" in
  xlsx)
    [[ "$RADAR_URL" =~ ^https://www\.gov\.br/conab/pt-br/atuacao/informacoes-agropecuarias/hortigranjeiros-prohort/arquivo-de-dados/prohort_mensal_[a-z]+_20[0-9]{2}\.xlsx$ ]]
    echo 'Consultar índice oficial do Prohort'
    curl --proto '=https' -fsS --max-time 25 --max-filesize 3000000 'https://www.gov.br/conab/pt-br/atuacao/informacoes-agropecuarias/hortigranjeiros-prohort/arquivo-de-dados/arquivos-de-dados' -o "$root/index"
    ;;
  pdf)
    [[ "$RADAR_URL" =~ ^https://www\.rj\.gov\.br/ceasa/sites/default/files/arquivos_paginas/[A-Za-z0-9%_.-]+\.pdf$ ]]
    command -v pdftotext >/dev/null || { sudo apt-get update -qq && sudo apt-get install -y -qq poppler-utils; }
    ;;
  *) exit 2 ;;
esac
[[ "$RADAR_RECEIVER" =~ ^https://[a-z0-9.-]+/ingest$ ]]
echo 'Baixar arquivo oficial'
curl --proto '=https' -fsS --retry 1 --retry-max-time 40 --max-time 25 --max-filesize 4000000 "$RADAR_URL" -o "$root/source"
hash=$(sha256sum "$root/source" | cut -d ' ' -f 1)
if [[ "$hash" == "$RADAR_PREVIOUS" ]]; then echo 'SHA oficial já processado'; exit 0; fi
echo 'Validar e extrair linhas'
python3 processar.py "$RADAR_KIND" "$RADAR_PERIOD" "$RADAR_URL" "$root/index" "$root/source" "$root/rows.json"
fingerprint=$(sha256sum "$root/rows.json" | cut -d ' ' -f 1)
echo 'Solicitar identidade de execução ao GitHub'
result=$(curl --proto '=https' -fsS --max-time 10 -H "Authorization: Bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "${ACTIONS_ID_TOKEN_REQUEST_URL}&audience=abastecimento-rj-importacao")
oidc=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["value"])' <<< "$result")
echo "::add-mask::$oidc"
echo 'Enviar linhas ao Worker'
curl --proto '=https' -fsS --retry 1 --retry-max-time 25 --max-time 10 \
  -H "Authorization: Bearer $oidc" -H "x-content-sha256: $fingerprint" -H 'content-type: application/json' \
  --data-binary "@$root/rows.json" "$RADAR_RECEIVER"

