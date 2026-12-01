"""Converte apenas o XLSX público explícito do Prohort. Python 3.11+, sem dependências."""
import argparse
import hashlib
import json
import re
import unicodedata
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlparse
from zipfile import ZipFile

BASE = "https://www.gov.br/conab/pt-br/atuacao/informacoes-agropecuarias/hortigranjeiros-prohort/arquivo-de-dados/"
NS = {"x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
FIELDS = ["periodo", "codigo_ceasa", "praca", "grupo", "produto", "variedade", "quantidade_publicada", "valor_brl", "preco_medio_brl_kg", "uf_origem", "municipio_origem", "microrregiao_origem", "linha_xlsx"]
HEADERS = ["cod ceasa", "ano", "mes", "quantidade", "valor (r$)", "preco medio (r$/kg)", "ceasa", "grupo", "produto nome", "variedade", "uf de origem", "municipio de origem", "microrregiao de origem"]
MONTHS = ("jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez")


def normalized(s):
    return " ".join("".join(c for c in unicodedata.normalize("NFD", str(s)) if unicodedata.category(c) != "Mn").lower().split())


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = set()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "a" and "href" in attrs:
            self.urls.add(urljoin(BASE + "arquivos-de-dados", attrs["href"]))


def verify_source(index, period, url):
    match = re.fullmatch(r"prohort_mensal_([a-z]+)_(20\d{2})\.xlsx", urlparse(url).path.rsplit("/", 1)[-1])
    parts = urlparse(url)
    if not match or not url.startswith(BASE) or parts.query or parts.fragment:
        raise ValueError("URL fora do diretório oficial")
    month = match[1][:3]
    if month not in MONTHS or f"{match[2]}-{MONTHS.index(month) + 1:02}" != period:
        raise ValueError("Período não coincide com o nome oficial")
    links = Links()
    links.feed(Path(index).read_text(encoding="utf-8"))
    if url not in links.urls:
        raise ValueError("O arquivo não está no índice oficial")


def safe_xml(zipfile, name):
    if zipfile.getinfo(name).file_size > 35_000_000:
        raise ValueError(f"XML acima do limite: {name}")
    data = zipfile.read(name)
    if b"<!DOCTYPE" in data or b"<!ENTITY" in data:
        raise ValueError("XML com declaração inesperada")
    return ET.fromstring(data)


def cell_text(cell, shared):
    if cell.get("t") == "inlineStr":
        return "".join(x.text or "" for x in cell.findall(".//x:t", NS))
    value = cell.findtext("x:v", "", NS)
    return shared[int(value)] if value and cell.get("t") == "s" else value


def read_rows(xlsx):
    if xlsx.stat().st_size > 4_000_000:
        raise ValueError("XLSX acima do limite")
    with ZipFile(xlsx) as doc:
        wb = safe_xml(doc, "xl/workbook.xml")
        if [x.get("name").lower() for x in wb.findall(".//x:sheet", NS)] != ["planilha1"]:
            raise ValueError("Aba mensal incompatível")
        shared = []
        if "xl/sharedStrings.xml" in doc.namelist():
            shared = ["".join(t.text or "" for t in x.findall(".//x:t", NS)) for x in safe_xml(doc, "xl/sharedStrings.xml").findall("x:si", NS)]
        sheet = safe_xml(doc, "xl/worksheets/sheet1.xml")
        for row in sheet.findall(".//x:sheetData/x:row", NS):
            yield int(row.get("r")), {re.match(r"[A-Z]+", c.get("r"))[0]: cell_text(c, shared) for c in row.findall("x:c", NS)}


def parse(xlsx, period):
    columns = None
    rows = []
    for line, cells in read_rows(xlsx):
        if columns is None:
            header = {normalized(v).replace("preco medico", "preco medio"): k for k, v in cells.items()}
            if all(h in header for h in HEADERS):
                columns = [header[h] for h in HEADERS]
            continue
        code, year, month, qty, total, price, place, group, product, variety, uf, city, micro = (cells.get(key, "") for key in columns)
        if code != "216" or normalized(place) != "ceasa/rj - rio de janeiro":
            continue
        if f"{year}-{month.zfill(2)}" != period or not product:
            raise ValueError(f"Período/produto incompatível na linha {line}")
        numeric = [float(x.replace(",", ".")) for x in (qty, total, price)]
        if not all(0 <= x < float("inf") for x in numeric):
            raise ValueError(f"Valores inválidos na linha {line}")
        rows.append([period, 216, place, group, product, variety or None, *numeric, uf or None, city or None, micro or None, line])
    if not rows:
        raise ValueError("Sem registros mensais RJ")
    return rows


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("index")
    cli.add_argument("period")
    cli.add_argument("url")
    cli.add_argument("xlsx", type=Path)
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    verify_source(args.index, args.period, args.url)
    rows = parse(args.xlsx, args.period)
    payload = dict(schema=1, period=args.period, source_url=args.url, source_sha256=hashlib.sha256(args.xlsx.read_bytes()).hexdigest(), fields=FIELDS, rows_count=len(rows), rows=rows)
    with args.output.open("x", encoding="utf-8") as dest:
        json.dump(payload, dest, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        dest.write("\n")
    print(args.period, len(rows), "linhas RJ, fonte", payload["source_sha256"])


if __name__ == "__main__":
    main()
