package main

import (
	"reflect"
	"testing"
)

func marks(ps ...int) [gridSize]bool {
	m := [gridSize]bool{freePos: true} // coringa do meio sempre marcado
	for _, p := range ps {
		m[p] = true
	}
	return m
}

func TestCompletedLines(t *testing.T) {
	all := []int{}
	for p := 0; p < gridSize; p++ {
		all = append(all, p)
	}
	cases := []struct {
		name string
		in   [gridSize]bool
		want []string
	}{
		{"nada", marks(), []string{}},
		{"linha do meio só com 4 eventos + coringa", marks(10, 11, 13, 14), []string{"row-3"}},
		{"coluna do meio só com 4 eventos + coringa", marks(2, 7, 17, 22), []string{"col-3"}},
		{"diagonal ↘ não conta", marks(0, 6, 18, 24), []string{}},
		{"diagonal ↙ não conta", marks(4, 8, 16, 20), []string{}},
		{"linha 1", marks(0, 1, 2, 3, 4), []string{"row-1"}},
		{"cheia", marks(all...), []string{"row-1", "row-2", "row-3", "row-4", "row-5", "col-1", "col-2", "col-3", "col-4", "col-5", "full"}},
	}
	for _, c := range cases {
		if got := completedLines(c.in); !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}
