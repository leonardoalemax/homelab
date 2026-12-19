package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestSteamAchievements(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /ISteamUser/GetPlayerSummaries/v2/", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"response":{"players":[{"steamid":"1","personaname":"alemax_pc","avatarfull":"https://a/1.jpg"}]}}`))
	})
	mux.HandleFunc("GET /IPlayerService/GetSteamLevel/v1/", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"response":{"player_level":42}}`))
	})
	mux.HandleFunc("GET /IPlayerService/GetOwnedGames/v1/", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"response":{"game_count":3,"games":[
			{"appid":10,"name":"Hades","playtime_forever":600},
			{"appid":20,"name":"Sem Conquistas","playtime_forever":30},
			{"appid":30,"name":"Nunca Jogado","playtime_forever":0},
			{"appid":40,"name":"Instável","playtime_forever":5},
			{"appid":50,"name":"Quebrado","playtime_forever":5}]}}`))
	})
	var mu sync.Mutex
	calls := 0
	flaky := 0
	steamRetryDelays = []time.Duration{0, 0}
	mux.HandleFunc("GET /ISteamUserStats/GetPlayerAchievements/v1/", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		calls++
		switch r.URL.Query().Get("appid") {
		case "40": // falha uma vez e depois responde
			if flaky++; flaky == 1 {
				w.WriteHeader(http.StatusBadGateway)
				return
			}
			w.Write([]byte(`{"playerstats":{"success":true,"achievements":[{"achieved":1,"unlocktime":1}]}}`))
		case "50": // sempre 502: pulado, sem derrubar a conta
			w.WriteHeader(http.StatusBadGateway)
		case "10":
			w.Write([]byte(`{"playerstats":{"success":true,"achievements":[{"achieved":1,"unlocktime":1700000000},{"achieved":1,"unlocktime":1710000000},{"achieved":0,"unlocktime":0}]}}`))
		default:
			w.WriteHeader(http.StatusBadRequest)
			w.Write([]byte(`{"playerstats":{"error":"Requested app has no stats","success":false}}`))
		}
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()
	t.Setenv("STEAM_API_BASE", srv.URL)
	t.Setenv("STEAM_API_KEY", "k")

	f, err := newSteamClient().fetchAchievements(context.Background(), "1")
	if err != nil {
		t.Fatal(err)
	}
	if f.level != 42 || f.player.Name != "alemax_pc" {
		t.Errorf("conta = %+v nível %d", f.player, f.level)
	}
	if calls != 2+2+3 {
		t.Errorf("fez %d chamadas, esperava 7 (só os jogados, com novas tentativas)", calls)
	}
	if len(f.skipped) != 1 || f.skipped[0].AppID != 50 {
		t.Errorf("pulados = %+v", f.skipped)
	}
	if len(f.titles) != 2 {
		t.Fatalf("jogos = %+v", f.titles)
	}
	g := f.titles[0]
	if g.AppID != 10 {
		g = f.titles[1]
	}
	if g.Achieved != 2 || g.Total != 3 || g.LastUnlocked == nil || g.LastUnlocked.Unix() != 1710000000 || !strings.Contains(*g.IconURL, "/10/") {
		t.Errorf("Hades = %+v", g)
	}
}
