package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// fakePSN imita o login (authorize → token) e a API de troféus.
func fakePSN(t *testing.T, npsso string) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/authz/v3/oauth/authorize", func(w http.ResponseWriter, r *http.Request) {
		if c, _ := r.Cookie("npsso"); c == nil || c.Value != npsso {
			w.Header().Set("Location", psnRedirectURI+"?error=login_required")
		} else {
			w.Header().Set("Location", psnRedirectURI+"?code=v3.abc")
		}
		w.WriteHeader(http.StatusFound)
	})
	mux.HandleFunc("POST /api/authz/v3/oauth/token", func(w http.ResponseWriter, r *http.Request) {
		r.ParseForm()
		if r.Header.Get("Authorization") != "Basic "+psnBasicAuth || r.Form.Get("code") != "v3.abc" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		json.NewEncoder(w).Encode(map[string]string{"access_token": "tok"})
	})
	authed := func(h http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("Authorization") != "Bearer tok" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			h(w, r)
		}
	}
	mux.HandleFunc("GET /api/trophy/v1/users/me/trophySummary", authed(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"accountId":"123","trophyLevel":321,"progress":40,"tier":4,"earnedTrophies":{"bronze":900,"silver":200,"gold":60,"platinum":12}}`))
	}))
	mux.HandleFunc("GET /api/userProfile/v1/internal/users/123/profiles", authed(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"onlineId":"alemax","avatars":[{"size":"s","url":"https://a/s.png"},{"size":"l","url":"https://a/l.png"}]}`))
	}))
	mux.HandleFunc("GET /api/trophy/v1/users/me/trophyTitles", authed(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("offset") == "0" {
			w.Write([]byte(`{"trophyTitles":[{"npServiceName":"trophy2","npCommunicationId":"NPWR1","trophyTitleName":"Astro Bot","trophyTitlePlatform":"PS5","progress":100,"definedTrophies":{"bronze":30,"silver":10,"gold":5,"platinum":1},"earnedTrophies":{"bronze":30,"silver":10,"gold":5,"platinum":1},"lastUpdatedDateTime":"2026-11-02T10:00:00Z"}],"totalItemCount":2,"nextOffset":1}`))
			return
		}
		w.Write([]byte(`{"trophyTitles":[{"npServiceName":"trophy","npCommunicationId":"NPWR2","trophyTitleName":"Bloodborne","trophyTitlePlatform":"PS4,PSVITA","progress":12,"definedTrophies":{"bronze":30},"earnedTrophies":{"bronze":4}}],"totalItemCount":2}`))
	}))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

func TestPSNFetch(t *testing.T) {
	srv := fakePSN(t, "good")
	t.Setenv("PSN_AUTH_BASE", srv.URL)
	t.Setenv("PSN_API_BASE", srv.URL)

	c := newPSNClient()
	sum, prof, err := c.account(context.Background(), "good")
	if err != nil {
		t.Fatal(err)
	}
	if prof.OnlineID != "alemax" || prof.avatar() != "https://a/l.png" {
		t.Errorf("perfil = %+v", prof)
	}
	if sum.Level != 321 || sum.Earned.Platinum != 12 {
		t.Errorf("resumo = %+v", sum)
	}
	var pages [][]psnTitle
	err = c.eachTitlesPage(context.Background(), func(page []psnTitle, total int) error {
		if total != 2 {
			t.Errorf("total = %d", total)
		}
		pages = append(pages, page)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(pages) != 2 || pages[1][0].Name != "Bloodborne" || pages[1][0].Platform != "PS4,PSVITA" {
		t.Errorf("páginas = %+v", pages)
	}

	if _, _, err := newPSNClient().account(context.Background(), "vencido"); !errors.Is(err, errPSNExpired) {
		t.Errorf("NPSSO inválido: err = %v", err)
	}
}

func TestPSNTokensAndHint(t *testing.T) {
	t.Setenv("PSN_NPSSO", " aaaa1111 , ,bbbb2222")
	if got := psnTokens(); len(got) != 2 || got[0] != "aaaa1111" {
		t.Errorf("psnTokens = %v", got)
	}
	if h := psnHint("abcdefgh1234"); !strings.HasSuffix(h, "1234") || strings.Contains(h, "abcd") {
		t.Errorf("psnHint = %q", h)
	}
}
