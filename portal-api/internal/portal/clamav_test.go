package portal

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"strings"
	"testing"
	"time"
)

func TestClamAVScannerAcceptsNULDelimitedCleanResponse(t *testing.T) {
	address, finished := clamAVTestServer(t, "stream: OK\x00")
	context, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()

	err := (ClamAVScanner{Address: address, Required: true}).Scan(context, strings.NewReader("safe image bytes"))
	if err != nil {
		t.Fatalf("Scan() = %v, want nil", err)
	}
	if err := <-finished; err != nil {
		t.Fatal(err)
	}
}

func TestClamAVScannerRejectsNULDelimitedVirusResponse(t *testing.T) {
	address, finished := clamAVTestServer(t, "stream: Eicar-Test-Signature FOUND\x00")
	context, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()

	err := (ClamAVScanner{Address: address, Required: true}).Scan(context, strings.NewReader("infected image bytes"))
	if err == nil || !strings.Contains(err.Error(), "rejected") {
		t.Fatalf("Scan() = %v, want scanner rejection", err)
	}
	if err := <-finished; err != nil {
		t.Fatal(err)
	}
}

func TestClamAVScannerHealthRequiresPONG(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	finished := make(chan error, 1)
	go func() {
		connection, err := listener.Accept()
		if err != nil {
			finished <- err
			return
		}
		defer connection.Close()
		command, err := bufio.NewReader(connection).ReadString('\x00')
		if err != nil {
			finished <- err
			return
		}
		if command != "zPING\x00" {
			finished <- fmt.Errorf("unexpected health command %q", command)
			return
		}
		_, err = io.WriteString(connection, "PONG\x00")
		finished <- err
	}()
	context, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := (ClamAVScanner{Address: listener.Addr().String(), Required: true}).Health(context); err != nil {
		t.Fatalf("Health() = %v, want nil", err)
	}
	if err := <-finished; err != nil {
		t.Fatal(err)
	}
}

func clamAVTestServer(t *testing.T, response string) (string, <-chan error) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	finished := make(chan error, 1)
	go func() {
		defer listener.Close()
		connection, err := listener.Accept()
		if err != nil {
			finished <- err
			return
		}
		defer connection.Close()
		reader := bufio.NewReader(connection)
		command, err := reader.ReadString('\x00')
		if err != nil {
			finished <- err
			return
		}
		if command != "zINSTREAM\x00" {
			finished <- fmt.Errorf("unexpected scanner command %q", command)
			return
		}
		var scanned bytes.Buffer
		for {
			var length [4]byte
			if _, err := io.ReadFull(reader, length[:]); err != nil {
				finished <- err
				return
			}
			size := binary.BigEndian.Uint32(length[:])
			if size == 0 {
				break
			}
			if _, err := io.CopyN(&scanned, reader, int64(size)); err != nil {
				finished <- err
				return
			}
		}
		if scanned.Len() == 0 {
			finished <- fmt.Errorf("scanner received no attachment bytes")
			return
		}
		_, err = io.WriteString(connection, response)
		finished <- err
	}()
	return listener.Addr().String(), finished
}
