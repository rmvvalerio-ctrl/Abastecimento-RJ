import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlsplit
from compactar_mensal_externo import BASE, parse, verify_source

kind, period, url, manifest, source, output = sys.argv[1:7]
raw = Path(source).read_bytes()
if not 0 < len(raw) <= 4_000_000:
    raise ValueError("tamanho de origem inválido")
sha = hashlib.sha256(raw).hexdigest()
if kind == "xlsx":
    verify_source(manifest, period, url)
    rows = parse(Path(source), period)
    rejected = 0
elif kind == "pdf":
    u = urlsplit(url)
    path = u.path.lower()
    if u.scheme != "https" or u.netloc != "www.rj.gov.br" or not path.startswith("/ceasa/") or not path.endswith(".pdf") or u.query or u.fragment or not raw.startswith(b"%PDF-"):
        raise ValueError("origem PDF inválida")
    content = subprocess.check_output(["pdftotext", "-layout", source, "-"], text=True, timeout=35)
    expected = "/".join(period.split("-")[::-1])
    if expected not in content or not re.search(r"MIN\s+MODAL\s+MAX", content, re.I):
        raise ValueError("data ou cabeçalho PDF incompatível")
    rows, rejected = [], 0
    def amount(s):
        return float(s.replace(".", "").replace(",", "."))
    for page, text in enumerate(content.split("\f"), 1):
        for line in text.splitlines():
            line = " ".join(line.split())
            m = re.fullmatch(r"(.+?)\s+([\d.]+,\d{2})\s+([\d.]+,\d{2})\s+([\d.]+,\d{2})", line)
            if not m:
                continue
            left = re.sub(r"\s+(?:[+−-]?[\d.,]+%|[+−-]?\d+,\d{2}|S\s*/\s*C|—|-)$", "", m[1], flags=re.I)
            pkg = re.search(r"\s((?:Cx|Caixa|Sc|Saco|Preg|Engr|Unid|Dúzia|Dz|Maço|Band|Fardo|Kg|Ama|Mol)\b.*)$", left, re.I)
            label = (left[:pkg.start()] if pkg else left).strip()
            low, modal, high = map(amount, m.groups()[1:])
            if not label or not 0 < low <= modal <= high:
                rejected += 1
                continue
            rows.append({"date":period,"product_class":label,"package":pkg[1] if pkg else None,
                         "min":low,"modal":modal,"max":high,"currency":"BRL","page":page,"source_url":url,"kind":"ficha comercial oficial"})
else:
    raise ValueError("tipo inválido")
if not rows:
    raise ValueError("origem sem linhas válidas")
document = {"kind":kind,"period":period,"source_url":url,"source_sha256":sha,"rejected":rejected,"rows":rows}
Path(output).write_text(json.dumps(document, separators=(",", ":"), ensure_ascii=False, allow_nan=False), encoding="utf-8")
