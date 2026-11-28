#!/usr/bin/env python3
"""Gera lib/fa-icons.json (lista de ícones grátis do Font Awesome para o seletor do admin).

Rode de novo se atualizar a versão do @fortawesome/fontawesome-free:  python3 scripts/gen-fa-icons.py
Cada item é "estilo|nome|Rótulo|termos de busca". Só estilos grátis: solid, regular e brands.
"""
import json, os

root = os.path.join(os.path.dirname(__file__), "..")
src = os.path.join(root, "node_modules/@fortawesome/fontawesome-free/metadata/icon-families.json")
dst = os.path.join(root, "lib/fa-icons.json")
data = json.load(open(src))
out = []
for name, v in sorted(data.items()):
    styles = {f["style"] for f in v.get("familyStylesByLicense", {}).get("free", []) if f["family"] == "classic"}
    terms = " ".join(dict.fromkeys(v.get("search", {}).get("terms", [])))
    for st in ("solid", "brands", "regular"):
        if st in styles:
            out.append(f"{st}|{name}|{v.get('label', name)}|{terms}")
json.dump(out, open(dst, "w"), ensure_ascii=False, separators=(",", ":"))
print(len(out), "ícones,", os.path.getsize(dst) // 1024, "KB")
