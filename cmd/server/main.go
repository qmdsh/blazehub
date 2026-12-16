package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"blazehub/internal/api"
	"blazehub/internal/config"
	"blazehub/internal/store"
	"blazehub/internal/sync"
)

func main() {
	configPath := flag.String("config", "./config.json", "配置文件路径（数据源/站点/精选/隐藏/覆盖均在此）")
	flag.Parse()

	holder, err := config.NewHolder(*configPath)
	if err != nil {
		log.Fatalf("加载配置失败: %v", err)
	}
	cfg := holder.Current()

	st, err := store.Open(cfg.DSN())
	if err != nil {
		log.Fatalf("连接 MySQL 失败: %v", err)
	}
	defer st.Close()

	eng := sync.New(holder, st)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	// 配置热加载 + 把精选/隐藏/覆盖应用到现有数据
	holder.StartWatch(ctx, 5*time.Second)
	if err := eng.ApplyConfigFlags(); err != nil {
		log.Printf("应用配置覆盖失败: %v", err)
	}

	srcs := cfg.EnabledSources()
	log.Printf("已加载 %d 个数据源（来自 %s）", len(srcs), *configPath)
	for _, s := range srcs {
		log.Printf("  - %s [%s] %s", s.Name, s.Type, s.URL)
	}
	log.Printf("站点: %s | 配置变更改 %s 即可，自动生效", cfg.Site.Name, *configPath)

	eng.StartScheduler(ctx)
	if cfg.Sync.AutoOnStart {
		go func() { _ = eng.SyncAll(context.Background()) }()
	}

	a := api.New(holder, st, eng)
	srv := &http.Server{
		Addr:              fmt.Sprintf("%s:%d", cfg.Listen, cfg.Port),
		Handler:           a.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("BlazeHub 启动: http://%s", srv.Addr)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("服务启动失败: %v", err)
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	<-sigCh
	log.Println("正在关闭服务...")
	shutdownCtx, c := context.WithTimeout(context.Background(), 15*time.Second)
	defer c()
	_ = srv.Shutdown(shutdownCtx)
	cancel()
	log.Println("已关闭")
}
