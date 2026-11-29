package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/niklas3852/maerchen-bot/portal-api/internal/portal"
)

func main() {
	config, err := portal.LoadConfig(portal.Environment())
	if err != nil {
		// Configuration and transport errors can contain connection strings or signed URLs.
		slog.Error("portal configuration is invalid")
		os.Exit(1)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	store, err := portal.NewPostgresStore(ctx, config.DatabaseURL)
	if err != nil {
		slog.Error("portal database is unavailable")
		os.Exit(1)
	}
	defer store.Close()
	blobs, err := portal.NewS3BlobStore(ctx, config)
	if err != nil {
		slog.Error("portal object storage is unavailable")
		os.Exit(1)
	}
	startupCheck, cancelStartupCheck := context.WithTimeout(ctx, 15*time.Second)
	defer cancelStartupCheck()
	if err := blobs.Health(startupCheck); err != nil {
		slog.Error("portal object storage is not writable")
		os.Exit(1)
	}
	scanner := portal.ClamAVScanner{Address: config.ClamAVAddress, Required: config.ClamAVRequired}
	if err := scanner.Health(startupCheck); err != nil {
		slog.Error("portal virus scanner is unavailable")
		os.Exit(1)
	}
	server := &http.Server{
		Addr:              config.Address,
		Handler:           portal.NewServer(config, store, blobs, scanner, nil, slog.Default()),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       45 * time.Second,
		WriteTimeout:      45 * time.Second,
		IdleTimeout:       90 * time.Second,
	}
	errorsChannel := make(chan error, 1)
	go func() {
		slog.Info("portal API is listening", "address", config.Address)
		errorsChannel <- server.ListenAndServe()
	}()
	select {
	case err := <-errorsChannel:
		if !errors.Is(err, http.ErrServerClosed) {
			slog.Error("portal API stopped unexpectedly")
			os.Exit(1)
		}
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdown); err != nil {
			slog.Error("portal API shutdown failed")
			os.Exit(1)
		}
	}
}
