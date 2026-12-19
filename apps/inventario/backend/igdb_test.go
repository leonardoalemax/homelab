package main

import (
	"slices"
	"testing"
)

func TestSearchTitle(t *testing.T) {
	cases := map[string]string{
		"Animal Crossing: New Horizons – Nintendo Switch 2 Edition": "Animal Crossing: New Horizons",
		"Hollow Knight - Nintendo Switch 2 Edition":                 "Hollow Knight",
		"Metroid Prime 4: Beyond – Nintendo Switch 2 Edition":       "Metroid Prime 4: Beyond",
		"A KING'S TALE: FINAL FANTASY XV":                           "A KING'S TALE: FINAL FANTASY XV",
		"Marvel's Spider-Man 2 Digital Deluxe Edition":              "Marvel's Spider-Man 2",
		"Hogwarts Legacy PS4 & PS5":                                 "Hogwarts Legacy",
		"DEATH STRANDING™ DIRECTOR'S CUT":                           "DEATH STRANDING DIRECTOR'S CUT",
		"Persona 5":                                                 "Persona 5",
	}
	for in, want := range cases {
		if got := searchTitle(in); got != want {
			t.Errorf("searchTitle(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestNormTitle(t *testing.T) {
	if got := normTitle("Pokémon Legends: Z-A"); got != "pokemon legends z a" {
		t.Errorf("got %q", got)
	}
	if normTitle("Ratchet & Clank") != normTitle("Ratchet and Clank") {
		t.Error("& e and deveriam casar")
	}
}

func TestPickCandidates(t *testing.T) {
	results := []igdbGame{
		{ID: 1, Name: "Persona 5 Royal", VersionParent: 2},
		{ID: 2, Name: "Persona 5"},
		{ID: 3, Name: "Persona 5: Dancing in Starlight"},
	}
	// nome exato ganha de resultado parecido que vem antes
	if got := pickCandidates("Persona 5", results); !slices.Equal(got, []int64{2}) {
		t.Errorf("Persona 5: got %v", got)
	}
	// edição/versão inclui o jogo pai como alternativa
	if got := pickCandidates("Persona 5 Royal", results); !slices.Equal(got, []int64{1, 2}) {
		t.Errorf("Royal: got %v", got)
	}
	// nada parecido o suficiente: não chuta
	if got := pickCandidates("Hades", results); len(got) != 0 {
		t.Errorf("Hades: got %v", got)
	}
	// nome alternativo também casa
	alt := []igdbGame{{ID: 9, Name: "Biohazard 4", AlternativeNames: []struct {
		Name string `json:"name"`
	}{{Name: "Resident Evil 4"}}}}
	if got := pickCandidates("Resident Evil 4", alt); !slices.Equal(got, []int64{9}) {
		t.Errorf("alt: got %v", got)
	}
}

func TestTTBHours(t *testing.T) {
	if h := (igdbTTB{Normally: 81000}).hours(); h != 22.5 {
		t.Errorf("got %v", h)
	}
	if h := (igdbTTB{Hastily: 3600}).hours(); h != 1 {
		t.Errorf("fallback hastily: got %v", h)
	}
}

func TestSearchKey(t *testing.T) {
	for in, want := range map[string]string{
		"Need for Speed™ Unbound":      "need for speed unbound",
		"Need for Speed: Unbound":      "need for speed unbound",
		"  NEED  for-Speed — Unbound ": "need for speed unbound",
		"Pokémon™ Legends: Z-A":        "pokemon legends z a",
		"Tom Clancy's The Division®":   "tom clancy s the division",
		`Say "hi"\`:                    "say hi",
	} {
		if got := searchKey(in); got != want {
			t.Errorf("searchKey(%q) = %q, quero %q", in, got, want)
		}
	}
}
