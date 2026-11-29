package portal

import (
	"bufio"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"strings"
)

type Scanner interface {
	Health(ctx context.Context) error
	Scan(ctx context.Context, body io.Reader) error
}

type ClamAVScanner struct {
	Address  string
	Required bool
}

func (scanner ClamAVScanner) Health(ctx context.Context) error {
	connection, err := (&net.Dialer{}).DialContext(ctx, "tcp", scanner.Address)
	if err != nil {
		if scanner.Required {
			return fmt.Errorf("connect virus scanner: %w", err)
		}
		return nil
	}
	defer connection.Close()
	if deadline, ok := ctx.Deadline(); ok {
		_ = connection.SetDeadline(deadline)
	}
	if _, err := connection.Write([]byte("zPING\x00")); err != nil {
		return fmt.Errorf("ping virus scanner: %w", err)
	}
	response, err := bufio.NewReader(connection).ReadString('\x00')
	if err != nil {
		return fmt.Errorf("read virus scanner ping: %w", err)
	}
	if strings.TrimSpace(strings.TrimSuffix(response, "\x00")) != "PONG" {
		return fmt.Errorf("virus scanner did not report ready")
	}
	return nil
}

func (scanner ClamAVScanner) Scan(ctx context.Context, body io.Reader) error {
	connection, err := (&net.Dialer{}).DialContext(ctx, "tcp", scanner.Address)
	if err != nil {
		if scanner.Required {
			return fmt.Errorf("connect virus scanner: %w", err)
		}
		return nil
	}
	defer connection.Close()
	if deadline, ok := ctx.Deadline(); ok {
		_ = connection.SetDeadline(deadline)
	}
	if _, err := connection.Write([]byte("zINSTREAM\x00")); err != nil {
		return fmt.Errorf("start virus scan: %w", err)
	}
	buffer := make([]byte, 64*1024)
	for {
		read, readErr := body.Read(buffer)
		if read > 0 {
			chunk := buffer[:read]
			var length [4]byte
			binary.BigEndian.PutUint32(length[:], uint32(len(chunk)))
			if _, err := connection.Write(length[:]); err != nil {
				return fmt.Errorf("stream virus scan: %w", err)
			}
			if _, err := connection.Write(chunk); err != nil {
				return fmt.Errorf("stream virus scan: %w", err)
			}
		}
		if errors.Is(readErr, io.EOF) {
			break
		}
		if readErr != nil {
			return fmt.Errorf("read attachment for virus scan: %w", readErr)
		}
	}
	if _, err := connection.Write([]byte{0, 0, 0, 0}); err != nil {
		return fmt.Errorf("finish virus scan: %w", err)
	}
	// zINSTREAM uses NUL-delimited commands and responses. Reading until a
	// newline makes ClamAV close an otherwise valid scan response as an error,
	// which rejects every upload despite a clean result.
	response, err := bufio.NewReader(connection).ReadString('\x00')
	if err != nil {
		return fmt.Errorf("read virus scan: %w", err)
	}
	response = strings.TrimSpace(strings.TrimSuffix(response, "\x00"))
	if !strings.HasSuffix(response, "OK") {
		return fmt.Errorf("attachment was rejected by the virus scanner")
	}
	return nil
}
