package source

import (
	"context"
	"net/http"

	"blazehub/internal/model"
)

// CustomFetcher 复用 catalog 解析器，支持任意 format-1 index.json / plugins.json URL
type CustomFetcher struct{}

func (f *CustomFetcher) Fetch(ctx context.Context, src *model.Source, client *http.Client) (*FetchResult, error) {
	c := &CatalogFetcher{}
	return c.Fetch(ctx, src, client)
}
