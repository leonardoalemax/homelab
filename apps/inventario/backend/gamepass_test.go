package main

import (
	"encoding/json"
	"testing"
)

func TestMsGamePassProduct(t *testing.T) {
	raw := `{"ProductId":"9NBFGKQLMV33","LocalizedProperties":[{"ProductTitle":" House Flipper ","Images":[
		{"ImagePurpose":"BoxArt","Uri":"//store-images.s-microsoft.com/box"},
		{"ImagePurpose":"Poster","Uri":"//store-images.s-microsoft.com/poster"}]}],
	"DisplaySkuAvailabilities":[{"Availabilities":[
		{"Conditions":{"EndDate":"2027-01-01T09:59:59.0000000Z"},"Remediations":null},
		{"Conditions":{"EndDate":"2027-01-01T09:59:59.0000000Z"},"Remediations":[{"BigId":"CFQ7TTC0KGQ8"}]},
		{"Conditions":{"EndDate":"9998-12-30T00:00:00.0000000Z"},"Remediations":[{"BigId":"CFQ7TTC0KHS0"}]}]}]}`
	var p msProduct
	if err := json.Unmarshal([]byte(raw), &p); err != nil {
		t.Fatal(err)
	}
	g := msGamePassProduct(p)
	if g.name != "House Flipper" || g.cover != "https://store-images.s-microsoft.com/poster" {
		t.Fatalf("nome/capa: %+v", g)
	}
	if g.end == nil || g.end.Format("2006-01-02") != "2026-12-31" {
		t.Fatalf("saída: %v", g.end)
	}
}

func TestGamePassPlan(t *testing.T) {
	for plan, want := range map[string][2]bool{
		"PC": {true, false}, "PC (teste)": {true, false}, "Ultimate": {true, true}, "Premium": {true, true}, "Essential": {false, false},
	} {
		pc, console := gamePassPlan(plan)
		if pc != want[0] || console != want[1] {
			t.Errorf("%s: %v %v", plan, pc, console)
		}
	}
}
