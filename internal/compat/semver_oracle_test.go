package compat

import (
	"encoding/json"
	"os"
	"testing"
)

func TestOracleDiff(t *testing.T) {
	raw, err := os.ReadFile("/tmp/oracle.json")
	if err != nil {
		t.Skip("no oracle file")
	}
	var data struct {
		Versions []string          `json:"versions"`
		Out      map[string][]bool `json:"out"`
	}
	if err := json.Unmarshal(raw, &data); err != nil {
		t.Fatal(err)
	}
	bad := 0
	for r, expect := range data.Out {
		for i, v := range data.Versions {
			got := Satisfies(v, r)
			if got != expect[i] {
				bad++
				if bad <= 30 {
					t.Errorf("range=%q version=%s got=%v want=%v", r, v, got, expect[i])
				}
			}
		}
	}
	if bad > 0 {
		t.Fatalf("total mismatches: %d", bad)
	}
	t.Logf("all %d ranges x %d versions match", len(data.Out), len(data.Versions))
}
