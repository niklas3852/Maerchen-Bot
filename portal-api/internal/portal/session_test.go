package portal

import "testing"

func TestSignedSessionValueRejectsTampering(t *testing.T) {
	value := SignedSessionValue("opaque-session-token", "session-signing-secret")
	if token, valid := VerifySignedSessionValue(value, "session-signing-secret"); !valid || token != "opaque-session-token" {
		t.Fatalf("valid signed session was rejected: token=%q valid=%t", token, valid)
	}
	if _, valid := VerifySignedSessionValue(value+"x", "session-signing-secret"); valid {
		t.Fatal("tampered signed session was accepted")
	}
	if _, valid := VerifySignedSessionValue(value, "other-signing-secret"); valid {
		t.Fatal("session signed with another secret was accepted")
	}
}
