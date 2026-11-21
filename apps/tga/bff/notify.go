package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"
)

// sendNotification manda um aviso para TGA_NOTIFY_URL. Formatos aceitos:
//   - webhook do Discord (https://discord.com/api/webhooks/...): corpo JSON {"content": ...}
//   - qualquer outra URL (ex.: ntfy.sh/<topico>): corpo texto puro, com cabeçalhos do ntfy.
func (a *App) sendNotification(ctx context.Context, title, body string) error {
	url := strings.TrimSpace(a.cfg.NotifyURL)
	if url == "" {
		return errors.New("TGA_NOTIFY_URL não está configurada")
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()

	var req *http.Request
	var err error
	if strings.Contains(url, "discord.com/api/webhooks") || strings.Contains(url, "discordapp.com/api/webhooks") {
		payload, _ := json.Marshal(map[string]string{"content": "**" + title + "**\n" + body})
		req, err = http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(payload))
		if err == nil {
			req.Header.Set("Content-Type", "application/json")
		}
	} else {
		req, err = http.NewRequestWithContext(ctx, http.MethodPost, url, strings.NewReader(body))
		if err == nil {
			req.Header.Set("Title", "TGA Bingo") // cabeçalhos HTTP: só ASCII
			req.Header.Set("Priority", "high")
			req.Header.Set("Tags", "tada")
		}
	}
	if err != nil {
		return err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<16))
	if resp.StatusCode >= 300 {
		return fmt.Errorf("o destino respondeu %d", resp.StatusCode)
	}
	return nil
}

// notifyAsync não trava a requisição do admin; o resultado vai para o log e para bingo_alerts.notified.
func (a *App) notifyAsync(alertID int, title, body string) {
	go func() {
		err := a.sendNotification(context.Background(), title, body)
		if err != nil {
			log.Printf("aviso de bingo (alerta %d) não enviado: %v", alertID, err)
			return
		}
		_, _ = a.db.Exec(context.Background(), `UPDATE bingo_alerts SET notified = true WHERE id = $1`, alertID)
	}()
}
