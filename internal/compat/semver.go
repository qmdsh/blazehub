// Package compat 负责插件与当前 DSH 版本的兼容性判定与元数据补全。
//
// semver.go 里的范围判定对齐 node-semver 在 includePrerelease=true 下的行为
// （DSH 的 evaluatePluginCompatibility 正是这样调用 semver.satisfies）。
package compat

import (
	"errors"
	"regexp"
	"strconv"
	"strings"
)

// Version 语义化版本（构建元数据不参与比较）
type Version struct {
	Major, Minor, Patch uint64
	Pre                 []string
}

var (
	reDigits = regexp.MustCompile(`^(0|[1-9][0-9]*)$`)
	reIdent  = regexp.MustCompile(`^[0-9A-Za-z-]+$`)
)

// ParseVersion 解析严格的 SemVer（允许前缀 v）
func ParseVersion(s string) (Version, error) {
	s = strings.TrimSpace(s)
	s = strings.TrimPrefix(s, "v")
	if i := strings.IndexByte(s, '+'); i >= 0 {
		s = s[:i]
	}
	preStr := ""
	if i := strings.IndexByte(s, '-'); i >= 0 {
		preStr = s[i+1:]
		s = s[:i]
	}
	parts := strings.Split(s, ".")
	if len(parts) != 3 {
		return Version{}, errors.New("invalid version")
	}
	nums := make([]uint64, 3)
	for i, p := range parts {
		if !reDigits.MatchString(p) {
			return Version{}, errors.New("invalid version number")
		}
		n, err := strconv.ParseUint(p, 10, 64)
		if err != nil {
			return Version{}, err
		}
		nums[i] = n
	}
	v := Version{Major: nums[0], Minor: nums[1], Patch: nums[2]}
	if preStr != "" {
		ids := strings.Split(preStr, ".")
		for _, id := range ids {
			if id == "" || !reIdent.MatchString(id) {
				return Version{}, errors.New("invalid prerelease")
			}
			if isNumeric(id) && len(id) > 1 && id[0] == '0' {
				return Version{}, errors.New("leading zero in prerelease")
			}
			v.Pre = append(v.Pre, id)
		}
	}
	return v, nil
}

func isNumeric(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func cmpNumStr(a, b string) int {
	// 位数少的数值更小（避免大整数溢出）
	if len(a) != len(b) {
		if len(a) < len(b) {
			return -1
		}
		return 1
	}
	if a == b {
		return 0
	}
	if a < b {
		return -1
	}
	return 1
}

func cmpPreID(a, b string) int {
	an, bn := isNumeric(a), isNumeric(b)
	switch {
	case an && bn:
		return cmpNumStr(a, b)
	case an && !bn:
		return -1
	case !an && bn:
		return 1
	default:
		if a == b {
			return 0
		}
		if a < b {
			return -1
		}
		return 1
	}
}

// Compare 返回 -1/0/1（SemVer 优先级比较）
func Compare(a, b Version) int {
	if a.Major != b.Major {
		if a.Major < b.Major {
			return -1
		}
		return 1
	}
	if a.Minor != b.Minor {
		if a.Minor < b.Minor {
			return -1
		}
		return 1
	}
	if a.Patch != b.Patch {
		if a.Patch < b.Patch {
			return -1
		}
		return 1
	}
	// 无预发布标识 > 有预发布标识
	if len(a.Pre) == 0 && len(b.Pre) == 0 {
		return 0
	}
	if len(a.Pre) == 0 {
		return 1
	}
	if len(b.Pre) == 0 {
		return -1
	}
	n := len(a.Pre)
	if len(b.Pre) < n {
		n = len(b.Pre)
	}
	for i := 0; i < n; i++ {
		if c := cmpPreID(a.Pre[i], b.Pre[i]); c != 0 {
			return c
		}
	}
	if len(a.Pre) == len(b.Pre) {
		return 0
	}
	if len(a.Pre) < len(b.Pre) {
		return -1
	}
	return 1
}

type comparator struct {
	op  string // > >= < <= =（空等价于 =）
	ver Version
	any bool
}

func (c comparator) test(v Version) bool {
	if c.any {
		return true
	}
	cmp := Compare(v, c.ver)
	switch c.op {
	case ">":
		return cmp > 0
	case ">=":
		return cmp >= 0
	case "<":
		return cmp < 0
	case "<=":
		return cmp <= 0
	default:
		return cmp == 0
	}
}

// Range 解析后的范围（OR 连接的比较器集合）
type Range struct {
	sets [][]comparator
}

func (r *Range) Test(v Version) bool {
	for _, set := range r.sets {
		ok := true
		for _, c := range set {
			if !c.test(v) {
				ok = false
				break
			}
		}
		if ok {
			return true
		}
	}
	return false
}

type partial struct {
	M, m, p string // 数字字符串或 "x" / "*" / ""
	pre     string
}

func isX(s string) bool {
	return s == "" || s == "x" || s == "X" || s == "*"
}

var reBuildStrip = regexp.MustCompile(`\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*`)
var reOpSpace = regexp.MustCompile(`(~>|[<>]=?|=|\^)\s+`)
var reHyphen = regexp.MustCompile(`^\s*(\S+)\s+-\s+(\S+)\s*$`)

// parsePartial 解析带 x/* 的版本片段（用于 ^、~、x-range、连字符范围）
func parsePartial(s string) (partial, error) {
	s = strings.TrimSpace(s)
	s = strings.TrimLeft(s, "vV= ")
	if i := strings.IndexByte(s, '+'); i >= 0 {
		s = s[:i]
	}
	pre := ""
	if i := strings.IndexByte(s, '-'); i >= 0 {
		pre = s[i+1:]
		s = s[:i]
		if pre == "" {
			return partial{}, errors.New("empty prerelease")
		}
		for _, id := range strings.Split(pre, ".") {
			if id == "" || !reIdent.MatchString(id) {
				return partial{}, errors.New("invalid prerelease")
			}
		}
	}
	parts := strings.Split(s, ".")
	if len(parts) > 3 || len(parts) == 0 {
		return partial{}, errors.New("invalid partial version")
	}
	out := partial{pre: pre}
	for i := 0; i < 3; i++ {
		v := ""
		if i < len(parts) {
			v = parts[i]
		}
		if isX(v) {
			v = "x"
		} else if !reDigits.MatchString(v) {
			return partial{}, errors.New("invalid partial number")
		}
		switch i {
		case 0:
			out.M = v
		case 1:
			out.m = v
		case 2:
			out.p = v
		}
	}
	// 预发布标识只能跟在完整的三段版本后
	if pre != "" && isX(out.p) {
		return partial{}, errors.New("prerelease without patch")
	}
	return out, nil
}

func incNum(s string) (string, error) {
	n, err := strconv.ParseUint(s, 10, 64)
	if err != nil {
		return "", err
	}
	return strconv.FormatUint(n+1, 10), nil
}

func verStr(M, m, p, pre string) string {
	s := M + "." + m + "." + p
	if pre != "" {
		s += "-" + pre
	}
	return s
}

func anyComparator() comparator { return comparator{any: true} }

// expandCaret 展开 ^ 范围（includePrerelease=true 语义）
func expandCaret(p partial) ([]comparator, error) {
	if isX(p.M) {
		return []comparator{anyComparator()}, nil
	}
	if isX(p.m) {
		hi, err := incNum(p.M)
		if err != nil {
			return nil, err
		}
		return parseSimpleList(">=" + p.M + ".0.0-0 <" + hi + ".0.0-0")
	}
	if isX(p.p) {
		if p.M == "0" {
			hi, err := incNum(p.m)
			if err != nil {
				return nil, err
			}
			return parseSimpleList(">=0." + p.m + ".0-0 <0." + hi + ".0-0")
		}
		hi, err := incNum(p.M)
		if err != nil {
			return nil, err
		}
		return parseSimpleList(">=" + p.M + "." + p.m + ".0-0 <" + hi + ".0.0-0")
	}
	if p.pre != "" {
		if p.M == "0" {
			if p.m == "0" {
				hi, err := incNum(p.p)
				if err != nil {
					return nil, err
				}
				return parseSimpleList(">=" + verStr(p.M, p.m, p.p, p.pre) + " <0.0." + hi + "-0")
			}
			hi, err := incNum(p.m)
			if err != nil {
				return nil, err
			}
			return parseSimpleList(">=" + verStr(p.M, p.m, p.p, p.pre) + " <0." + hi + ".0-0")
		}
		hi, err := incNum(p.M)
		if err != nil {
			return nil, err
		}
		return parseSimpleList(">=" + verStr(p.M, p.m, p.p, p.pre) + " <" + hi + ".0.0-0")
	}
	if p.M == "0" {
		if p.m == "0" {
			hi, err := incNum(p.p)
			if err != nil {
				return nil, err
			}
			return parseSimpleList(">=" + verStr(p.M, p.m, p.p, "") + " <0.0." + hi + "-0")
		}
		hi, err := incNum(p.m)
		if err != nil {
			return nil, err
		}
		return parseSimpleList(">=" + verStr(p.M, p.m, p.p, "") + " <0." + hi + ".0-0")
	}
	hi, err := incNum(p.M)
	if err != nil {
		return nil, err
	}
	return parseSimpleList(">=" + verStr(p.M, p.m, p.p, "") + " <" + hi + ".0.0-0")
}

// expandTilde 展开 ~ / ~> 范围
func expandTilde(p partial) ([]comparator, error) {
	if isX(p.M) {
		return []comparator{anyComparator()}, nil
	}
	if isX(p.m) {
		hi, err := incNum(p.M)
		if err != nil {
			return nil, err
		}
		return parseSimpleList(">=" + p.M + ".0.0-0 <" + hi + ".0.0-0")
	}
	if isX(p.p) {
		hi, err := incNum(p.m)
		if err != nil {
			return nil, err
		}
		return parseSimpleList(">=" + p.M + "." + p.m + ".0-0 <" + p.M + "." + hi + ".0-0")
	}
	hi, err := incNum(p.m)
	if err != nil {
		return nil, err
	}
	if p.pre != "" {
		return parseSimpleList(">=" + verStr(p.M, p.m, p.p, p.pre) + " <" + p.M + "." + hi + ".0-0")
	}
	return parseSimpleList(">=" + verStr(p.M, p.m, p.p, "") + " <" + p.M + "." + hi + ".0-0")
}

// expandXRange 展开普通比较符与 x-range
func expandXRange(op string, p partial) ([]comparator, error) {
	xM := isX(p.M)
	xm := xM || isX(p.m)
	xp := xm || isX(p.p)
	if op == "=" && xp {
		op = ""
	}
	if xM {
		if op == ">" || op == "<" {
			return parseSimpleList("<0.0.0-0")
		}
		return []comparator{anyComparator()}, nil
	}
	if op != "" && xp {
		m, pv := p.m, p.p
		if xm {
			m = "0"
		}
		pv = "0"
		M := p.M
		switch op {
		case ">":
			op = ">="
			if xm {
				n, err := incNum(M)
				if err != nil {
					return nil, err
				}
				M, m, pv = n, "0", "0"
			} else {
				n, err := incNum(m)
				if err != nil {
					return nil, err
				}
				m, pv = n, "0"
			}
		case "<=":
			op = "<"
			if xm {
				n, err := incNum(M)
				if err != nil {
					return nil, err
				}
				M = n
			} else {
				n, err := incNum(m)
				if err != nil {
					return nil, err
				}
				m = n
			}
		}
		return parseSimpleList(op + M + "." + m + "." + pv + "-0")
	}
	if xm {
		hi, err := incNum(p.M)
		if err != nil {
			return nil, err
		}
		return parseSimpleList(">=" + p.M + ".0.0-0 <" + hi + ".0.0-0")
	}
	if xp {
		hi, err := incNum(p.m)
		if err != nil {
			return nil, err
		}
		return parseSimpleList(">=" + p.M + "." + p.m + ".0-0 <" + p.M + "." + hi + ".0-0")
	}
	return parseSimpleList(op + verStr(p.M, p.m, p.p, p.pre))
}

func parseSimpleList(exprs string) ([]comparator, error) {
	fields := strings.Fields(exprs)
	out := make([]comparator, 0, len(fields))
	for _, f := range fields {
		c, err := parseSimple(f)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, nil
}

func parseSimple(expr string) (comparator, error) {
	expr = strings.TrimSpace(expr)
	if expr == "" {
		return anyComparator(), nil
	}
	op := ""
	for _, cand := range []string{">=", "<=", ">", "<", "="} {
		if strings.HasPrefix(expr, cand) {
			op = cand
			expr = strings.TrimSpace(expr[len(cand):])
			break
		}
	}
	if expr == "" {
		if op == "" {
			return anyComparator(), nil
		}
		return comparator{}, errors.New("invalid comparator")
	}
	v, err := ParseVersion(expr)
	if err != nil {
		return comparator{}, err
	}
	if op == "=" {
		op = ""
	}
	return comparator{op: op, ver: v}, nil
}

// expandHyphen 展开 "1.2.3 - 2.3.4"
func expandHyphen(fromS, toS string) ([]comparator, error) {
	from, err := parsePartial(fromS)
	if err != nil {
		return nil, err
	}
	to, err := parsePartial(toS)
	if err != nil {
		return nil, err
	}
	parts := []string{}
	if isX(from.M) {
		// 无下界
	} else if isX(from.m) {
		parts = append(parts, ">="+from.M+".0.0-0")
	} else if isX(from.p) {
		parts = append(parts, ">="+from.M+"."+from.m+".0-0")
	} else if from.pre != "" {
		parts = append(parts, ">="+verStr(from.M, from.m, from.p, from.pre))
	} else {
		parts = append(parts, ">="+from.M+"."+from.m+"."+from.p+"-0")
	}
	if isX(to.M) {
		// 无上界
	} else if isX(to.m) {
		hi, err := incNum(to.M)
		if err != nil {
			return nil, err
		}
		parts = append(parts, "<"+hi+".0.0-0")
	} else if isX(to.p) {
		hi, err := incNum(to.m)
		if err != nil {
			return nil, err
		}
		parts = append(parts, "<"+to.M+"."+hi+".0-0")
	} else if to.pre != "" {
		parts = append(parts, "<="+verStr(to.M, to.m, to.p, to.pre))
	} else {
		hi, err := incNum(to.p)
		if err != nil {
			return nil, err
		}
		parts = append(parts, "<"+to.M+"."+to.m+"."+hi+"-0")
	}
	if len(parts) == 0 {
		return []comparator{anyComparator()}, nil
	}
	return parseSimpleList(strings.Join(parts, " "))
}

func expandToken(tok string) ([]comparator, error) {
	if tok == "" {
		return nil, nil
	}
	switch {
	case strings.HasPrefix(tok, "^"):
		p, err := parsePartial(tok[1:])
		if err != nil {
			return nil, err
		}
		return expandCaret(p)
	case strings.HasPrefix(tok, "~>"):
		p, err := parsePartial(tok[2:])
		if err != nil {
			return nil, err
		}
		return expandTilde(p)
	case strings.HasPrefix(tok, "~"):
		p, err := parsePartial(tok[1:])
		if err != nil {
			return nil, err
		}
		return expandTilde(p)
	}
	op := ""
	rest := tok
	for _, cand := range []string{">=", "<=", ">", "<", "="} {
		if strings.HasPrefix(tok, cand) {
			op = cand
			rest = tok[len(cand):]
			break
		}
	}
	p, err := parsePartial(rest)
	if err != nil {
		return nil, err
	}
	return expandXRange(op, p)
}

func parseRangePart(part string) ([]comparator, error) {
	part = strings.TrimSpace(part)
	if part == "" {
		return []comparator{anyComparator()}, nil
	}
	part = reBuildStrip.ReplaceAllString(part, "")
	if m := reHyphen.FindStringSubmatch(part); m != nil {
		return expandHyphen(m[1], m[2])
	}
	part = reOpSpace.ReplaceAllString(part, "$1")
	fields := strings.Fields(part)
	if len(fields) == 0 {
		return []comparator{anyComparator()}, nil
	}
	out := []comparator{}
	for _, f := range fields {
		cs, err := expandToken(f)
		if err != nil {
			return nil, err
		}
		out = append(out, cs...)
	}
	if len(out) == 0 {
		out = append(out, anyComparator())
	}
	return out, nil
}

// ParseRange 解析 npm 风格版本范围（includePrerelease=true 语义）
func ParseRange(s string) (*Range, error) {
	raw := strings.TrimSpace(s)
	if raw == "" {
		return nil, errors.New("empty range")
	}
	raw = regexp.MustCompile(`\s+`).ReplaceAllString(raw, " ")
	parts := strings.Split(raw, "||")
	r := &Range{}
	for _, p := range parts {
		ps := strings.TrimSpace(p)
		if ps == "" {
			continue
		}
		cs, err := parseRangePart(ps)
		if err != nil {
			return nil, err
		}
		r.sets = append(r.sets, cs)
	}
	if len(r.sets) == 0 {
		return nil, errors.New("invalid range")
	}
	return r, nil
}

// ValidVersion 是否为合法的 SemVer 版本号
func ValidVersion(s string) bool {
	_, err := ParseVersion(s)
	return err == nil
}

// Satisfies 判定版本是否满足范围；与 DSH 一致：空范围/非法范围返回 false
func Satisfies(version, rangeStr string) bool {
	if strings.TrimSpace(rangeStr) == "" {
		return false
	}
	v, err := ParseVersion(version)
	if err != nil {
		return false
	}
	r, err := ParseRange(rangeStr)
	if err != nil {
		return false
	}
	return r.Test(v)
}
