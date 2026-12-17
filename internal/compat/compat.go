package compat

import (
	"sort"
	"strings"
)

// Requirement 从 package.json 清单里提取出的 DSH 版本要求
type Requirement struct {
	DSHRange   string   // engines.dsh（存在时单独决定）
	PeerRanges []string // peerDependencies 里 @deepseek-ai/dsh* 的去重范围列表
	Version    string   // 清单版本号
}

func strVal(v any) string {
	if s, ok := v.(string); ok {
		return strings.TrimSpace(s)
	}
	return ""
}

func isDSHPeer(name string) bool {
	return name == "@deepseek-ai/dsh" || strings.HasPrefix(name, "@deepseek-ai/dsh-")
}

// RequirementFromManifest 按 DSH 的规则提取要求：有 engines.dsh 时只看它，否则看 dsh 相关 peers
func RequirementFromManifest(engines, peers map[string]any, version string) Requirement {
	req := Requirement{Version: strings.TrimSpace(version)}
	if engines != nil {
		if raw, ok := engines["dsh"]; ok {
			rng := strVal(raw)
			if rng != "" {
				req.DSHRange = rng
				return req
			}
		}
	}
	if len(peers) > 0 {
		seen := map[string]bool{}
		var list []string
		for k, v := range peers {
			if !isDSHPeer(k) {
				continue
			}
			r := strVal(v)
			if r == "" || seen[r] {
				continue
			}
			seen[r] = true
			list = append(list, r)
		}
		sort.Strings(list)
		req.PeerRanges = list
	}
	return req
}

// Evaluate 判断插件要求是否匹配当前 DSH 版本。
// known=false 表示没有任何版本要求信息（DSH 会视为兼容）；
// known=true 且 compatible=false 表示安装时会被 DSH 以 incompatible-version 拒绝。
func Evaluate(runtimeVersion, dshRange string, peerRanges []string) (compatible bool, known bool, requirement string) {
	rv := strings.TrimSpace(runtimeVersion)
	if rv == "" {
		return true, false, ""
	}
	if strings.TrimSpace(dshRange) != "" {
		return Satisfies(rv, dshRange), true, dshRange
	}
	if len(peerRanges) > 0 {
		peers := make([]string, 0, len(peerRanges))
		for _, r := range peerRanges {
			r = strings.TrimSpace(r)
			if r == "" || peersHas(peers, r) {
				continue
			}
			peers = append(peers, r)
		}
		if len(peers) == 0 {
			return true, false, ""
		}
		ok := true
		for _, r := range peers {
			if r == "workspace:^" || r == "workspace:~" || r == "workspace:*" {
				continue
			}
			if !Satisfies(rv, r) {
				ok = false
				break
			}
		}
		return ok, true, strings.Join(peers, " && ")
	}
	return true, false, ""
}

func peersHas(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}
