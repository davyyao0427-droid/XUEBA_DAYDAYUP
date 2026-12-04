package testdb

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"xueba.local/server/internal/content"
)

func ReadTextbook(t *testing.T, path string) content.Textbook {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	book, err := content.DecodeTextbook(f)
	if err != nil {
		t.Fatal(err)
	}
	return book
}

func ImportTextbook(t *testing.T, db *pgxpool.Pool, book content.Textbook) int {
	t.Helper()
	ctx := context.Background()
	conn, err := db.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Release()
	version, err := content.ImportTextbook(ctx, conn.Conn(), book)
	if err != nil {
		t.Fatal(err)
	}
	return version
}
