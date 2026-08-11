"""Curated USDA-sourced generic foods for reliable unbranded search."""

from __future__ import annotations

import difflib
import re


GENERIC_FOODS = [
    {"name":"Banana","aliases":["banana","banane","bananen","bananas"],"serving":118,"per100":{"kcal":89,"protein":1.1,"carbs":22.8,"fat":0.3,"fiber":2.6,"sugars":12.2,"sodium_mg":1,"potassium_mg":358,"calcium_mg":5,"iron_mg":0.26,"magnesium_mg":27,"zinc_mg":0.15,"vitamin_c_mg":8.7}},
    {"name":"Apfel","aliases":["apfel","aepfel","äpfel","apple","apples"],"serving":182,"per100":{"kcal":52,"protein":0.3,"carbs":13.8,"fat":0.2,"fiber":2.4,"sugars":10.4,"sodium_mg":1,"potassium_mg":107,"calcium_mg":6,"iron_mg":0.12,"magnesium_mg":5,"zinc_mg":0.04,"vitamin_c_mg":4.6}},
    {"name":"Milch (Vollmilch 3,5%)","aliases":["milch","vollmilch","milk","whole milk"],"serving":250,"per100":{"kcal":61,"protein":3.2,"carbs":4.8,"fat":3.3,"sugars":4.8,"sodium_mg":43,"potassium_mg":150,"calcium_mg":113,"vitamin_d_ug":0.03,"vitamin_b12_ug":0.45}},
    {"name":"Ei (Hühnerei)","aliases":["ei","eier","egg","eggs"],"serving":50,"per100":{"kcal":143,"protein":12.6,"carbs":0.7,"fat":9.5,"cholesterol_mg":372,"sodium_mg":142,"potassium_mg":138,"calcium_mg":56,"iron_mg":1.8,"magnesium_mg":12,"zinc_mg":1.3,"vitamin_d_ug":2.0,"vitamin_b12_ug":0.89}},
    {"name":"Reis (gekocht)","aliases":["reis","rice"],"serving":158,"per100":{"kcal":130,"protein":2.7,"carbs":28.2,"fat":0.3,"fiber":0.4,"sodium_mg":1,"potassium_mg":35,"calcium_mg":10,"iron_mg":0.2,"magnesium_mg":12,"zinc_mg":0.5}},
    {"name":"Kartoffel (gekocht)","aliases":["kartoffel","kartoffeln","erdapfel","potato","potatoes"],"serving":150,"per100":{"kcal":87,"protein":1.9,"carbs":20.1,"fat":0.1,"fiber":1.8,"potassium_mg":379,"magnesium_mg":22,"iron_mg":0.31,"vitamin_c_mg":13}},
    {"name":"Brot (Weißbrot/Toast)","aliases":["brot","toast","weissbrot","weißbrot","bread"],"serving":50,"per100":{"kcal":265,"protein":9,"carbs":49,"fat":3.2,"fiber":2.7,"sugars":5,"sodium_mg":491,"potassium_mg":115,"calcium_mg":144,"iron_mg":3.6,"magnesium_mg":25,"zinc_mg":0.85}},
    {"name":"Vollkornbrot","aliases":["vollkornbrot","roggenbrot","rye bread","whole grain bread"],"serving":50,"per100":{"kcal":247,"protein":13,"carbs":41,"fat":3.4,"fiber":7,"sugars":4,"sodium_mg":400,"potassium_mg":250,"calcium_mg":60,"iron_mg":2.5,"magnesium_mg":80,"zinc_mg":1.8}},
    {"name":"Haferflocken","aliases":["haferflocken","hafer","oats","oatmeal"],"serving":40,"per100":{"kcal":389,"protein":16.9,"carbs":66.3,"fat":6.9,"fiber":10.6,"sugars":0.99,"sodium_mg":2,"potassium_mg":429,"calcium_mg":54,"iron_mg":4.7,"magnesium_mg":177,"zinc_mg":4.0}},
    {"name":"Hähnchenbrust (gegart)","aliases":["hühnerbrust","haehnchenbrust","hähnchenbrust","hähnchen","haehnchen","huhn","chicken","chicken breast"],"serving":140,"per100":{"kcal":165,"protein":31,"carbs":0,"fat":3.6,"sodium_mg":74,"potassium_mg":256,"calcium_mg":15,"iron_mg":1.0,"magnesium_mg":29,"zinc_mg":1.0,"vitamin_b12_ug":0.3}},
    {"name":"Lachs (gegart)","aliases":["lachs","salmon"],"serving":150,"per100":{"kcal":206,"protein":22,"carbs":0,"fat":12,"sodium_mg":59,"potassium_mg":384,"calcium_mg":9,"iron_mg":0.3,"magnesium_mg":29,"zinc_mg":0.5,"vitamin_d_ug":11,"vitamin_b12_ug":3.2}},
    {"name":"Thunfisch (Dose)","aliases":["thunfisch","thon","tuna"],"serving":100,"per100":{"kcal":116,"protein":25.5,"carbs":0,"fat":0.8,"sodium_mg":247,"potassium_mg":237,"iron_mg":1.1,"magnesium_mg":27,"zinc_mg":0.5,"vitamin_b12_ug":2.6}},
    {"name":"Rindfleisch (gegart)","aliases":["rindfleisch","rindschnitzel","beef","steak"],"serving":150,"per100":{"kcal":250,"protein":26,"carbs":0,"fat":15,"sodium_mg":72,"potassium_mg":318,"iron_mg":2.6,"magnesium_mg":21,"zinc_mg":5.2,"vitamin_b12_ug":2.2}},
    {"name":"Tomate","aliases":["tomate","tomaten","tomato","tomatoes"],"serving":123,"per100":{"kcal":18,"protein":0.9,"carbs":3.9,"fat":0.2,"fiber":1.2,"sugars":2.6,"sodium_mg":5,"potassium_mg":237,"calcium_mg":10,"iron_mg":0.27,"magnesium_mg":11,"zinc_mg":0.17,"vitamin_c_mg":13.7}},
    {"name":"Gurke","aliases":["gurke","gurken","cucumber","cucumbers"],"serving":100,"per100":{"kcal":15,"protein":0.65,"carbs":3.6,"fat":0.1,"fiber":0.5,"potassium_mg":147,"vitamin_c_mg":2.8}},
    {"name":"Karotte","aliases":["karotte","karotten","möhre","möhren","mohre","mohren","carrot","carrots"],"serving":61,"per100":{"kcal":41,"protein":0.9,"carbs":9.6,"fat":0.2,"fiber":2.8,"sugars":4.7,"sodium_mg":69,"potassium_mg":320,"calcium_mg":33,"iron_mg":0.3,"magnesium_mg":12,"zinc_mg":0.24,"vitamin_c_mg":5.9}},
    {"name":"Orange","aliases":["orange","orangen","apfelsine","apfelsinen"],"serving":131,"per100":{"kcal":47,"protein":0.9,"carbs":11.8,"fat":0.1,"fiber":2.4,"sugars":9.4,"potassium_mg":181,"calcium_mg":40,"vitamin_c_mg":53}},
    {"name":"Erdbeeren","aliases":["erdbeere","erdbeeren","strawberry","strawberries"],"serving":100,"per100":{"kcal":32,"protein":0.7,"carbs":7.7,"fat":0.3,"fiber":2.0,"sugars":4.9,"potassium_mg":153,"magnesium_mg":13,"vitamin_c_mg":58.8}},
    {"name":"Weintrauben","aliases":["traube","trauben","weintrauben","grape","grapes"],"serving":100,"per100":{"kcal":69,"protein":0.7,"carbs":18.1,"fat":0.2,"fiber":0.9,"sugars":15.5,"potassium_mg":191,"vitamin_c_mg":3.2}},
    {"name":"Joghurt (natur)","aliases":["joghurt","yoghurt","yogurt"],"serving":150,"per100":{"kcal":61,"protein":3.5,"carbs":4.7,"fat":3.3,"sodium_mg":46,"potassium_mg":155,"calcium_mg":121,"vitamin_b12_ug":0.37}},
    {"name":"Hüttenkäse","aliases":["hüttenkäse","huettenkaese","cottage cheese"],"serving":100,"per100":{"kcal":98,"protein":11.1,"carbs":3.4,"fat":4.3,"sodium_mg":364,"potassium_mg":104,"calcium_mg":83,"vitamin_b12_ug":0.63}},
    {"name":"Quark (Magerquark)","aliases":["quark","magerquark","topfen"],"serving":250,"per100":{"kcal":66,"protein":12,"carbs":4,"fat":0.3,"sodium_mg":35,"potassium_mg":110,"calcium_mg":91}},
    {"name":"Skyr","aliases":["skyr","icelandic yogurt"],"serving":200,"per100":{"kcal":59,"protein":10.6,"carbs":4.1,"fat":0.2,"calcium_mg":150}},
    {"name":"Mandeln","aliases":["mandel","mandeln","almond","almonds"],"serving":30,"per100":{"kcal":579,"protein":21.2,"carbs":21.6,"fat":49.9,"fiber":12.5,"sugars":4.4,"sodium_mg":1,"potassium_mg":733,"calcium_mg":269,"iron_mg":3.7,"magnesium_mg":270,"zinc_mg":3.1}},
    {"name":"Erdnussbutter","aliases":["erdnussbutter","peanut butter"],"serving":20,"per100":{"kcal":588,"protein":25,"carbs":20,"fat":50,"fiber":6,"sugars":9,"sodium_mg":17,"potassium_mg":558,"magnesium_mg":168,"zinc_mg":2.5}},
    {"name":"Nudeln (gekocht)","aliases":["nudeln","pasta","spaghetti","spätzle","spaetzle","noodles"],"serving":140,"per100":{"kcal":131,"protein":5,"carbs":25,"fat":1.1,"fiber":1.8,"sodium_mg":1,"potassium_mg":44,"iron_mg":1.3,"magnesium_mg":18}},
    {"name":"Olivenöl","aliases":["olivenöl","olivenoel","olive oil"],"serving":10,"per100":{"kcal":884,"protein":0,"carbs":0,"fat":100,"sat_fat":13.8}},
]

_FOLD_CHARS = str.maketrans({"ä": "a", "ö": "o", "ü": "u", "ß": "ss"})


def fold(value: str) -> str:
    """Lowercase text and fold German special characters for matching."""
    return value.lower().translate(_FOLD_CHARS)


def find_generic_foods(query: str, limit: int = 3) -> list[dict]:
    """Return the best curated generic-food matches in normalized API shape."""
    tokens = re.findall(r"[a-z0-9]+", fold(query))
    if not tokens or limit <= 0:
        return []

    scored = []
    for food in GENERIC_FOODS:
        alias_words = []
        for alias in food["aliases"]:
            alias_words.extend(re.findall(r"[a-z0-9]+", fold(alias)))

        score = 0
        for token in tokens:
            token_score = 0
            for alias_word in alias_words:
                if alias_word == token:
                    token_score = max(token_score, 3)
                elif token in alias_word or token.startswith(alias_word):
                    token_score = max(token_score, 2)
                elif difflib.SequenceMatcher(None, token, alias_word).ratio() >= 0.75:
                    token_score = max(token_score, 1)
            score += token_score

        if score >= 1:
            scored.append((score, food))

    scored.sort(key=lambda entry: (-entry[0], entry[1]["name"]))
    return [
        {
            "name": food["name"],
            "brand": "",
            "code": "",
            "per100": {key: float(value) for key, value in food["per100"].items()},
            "serving": {"g": float(food["serving"])},
        }
        for _, food in scored[:limit]
    ]
