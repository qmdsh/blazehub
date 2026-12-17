package source

import "testing"

func TestParseGitHubOwner(t *testing.T) {
	cases := []struct {
		in   string
		want string
		ok   bool
	}{
		{"https://github.com/qmdsh", "qmdsh", true},
		{"https://github.com/qmdsh/", "qmdsh", true},
		{"https://github.com/qmdsh?tab=repositories", "qmdsh", true},
		{"https://github.com/qmdsh/blazehub", "qmdsh", true},
		{"github.com/qmdsh", "qmdsh", true},
		{"qmdsh", "qmdsh", true},
		{"https://gitlab.com/qmdsh", "", false},
		{"https://github.com/", "", false},
		{"", "", false},
		{"https://github.com/-bad-", "", false},
	}
	for _, c := range cases {
		got, err := ParseGitHubOwner(c.in)
		if c.ok && (err != nil || got != c.want) {
			t.Errorf("ParseGitHubOwner(%q) = %q, %v; want %q", c.in, got, err, c.want)
		}
		if !c.ok && err == nil {
			t.Errorf("ParseGitHubOwner(%q) expected error, got %q", c.in, got)
		}
	}
}

func TestIsDSHPluginManifest(t *testing.T) {
	if !isDSHPluginManifest(map[string]any{"dsh": map[string]any{"bundle": true}}, nil) {
		t.Error("dsh 字段应识别为 DSH 插件")
	}
	if !isDSHPluginManifest(map[string]any{"keywords": []any{"dsh-plugin"}}, nil) {
		t.Error("keywords dsh-plugin 应识别为 DSH 插件")
	}
	if !isDSHPluginManifest(map[string]any{"peerDependencies": map[string]any{"@deepseek-ai/dsh-tools": ">=0.2.0"}}, nil) {
		t.Error("dsh peerDependencies 应识别为 DSH 插件")
	}
	if isDSHPluginManifest(map[string]any{"name": "blazehub", "type": "module"}, []string{"go", "mysql"}) {
		t.Error("普通仓库不应识别为 DSH 插件")
	}
}
