package content

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"reflect"
	"strconv"
	"strings"
	"sync/atomic"
)

// Store publishes each validated configuration as one snapshot.
type Store struct {
	path    string
	current atomic.Pointer[Config]
}

// OpenConfig requires a valid initial release before the service can start.
func OpenConfig(path string) (*Store, error) {
	store := &Store{path: path}
	if err := store.Reload(); err != nil {
		return nil, err
	}
	return store, nil
}

// Snapshot returns one consistent release for an operation. Callers must treat
// the configuration (including its maps and slices) as read-only.
func (s *Store) Snapshot() *Config {
	return s.current.Load()
}

// Reload only publishes after the complete replacement has passed validation.
// The process invokes Reload serially from its SIGHUP loop.
func (s *Store) Reload() error {
	cfg, err := loadConfig(s.path)
	if err != nil {
		return err
	}
	s.current.Store(cfg)
	return nil
}

func loadConfig(path string) (*Config, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		var pathErr *os.PathError
		if errors.As(err, &pathErr) {
			err = pathErr.Err // The file path may contain private information.
		}
		return nil, fmt.Errorf("read configuration: %w", err)
	}
	var cfg Config
	if err := json.Unmarshal(data, &cfg); err != nil {
		var syntax *json.SyntaxError
		var mismatch *json.UnmarshalTypeError
		switch {
		case errors.As(err, &syntax):
			return nil, fmt.Errorf("invalid configuration JSON at byte %d", syntax.Offset)
		case errors.As(err, &mismatch):
			return nil, fmt.Errorf("invalid configuration field type at byte %d", mismatch.Offset)
		default:
			return nil, errors.New("invalid configuration JSON")
		}
	}
	// Unmarshal checks syntax and types but merges duplicate keys and silently
	// accepts missing or null fields. Inspect the original members before publishing.
	d := json.NewDecoder(bytes.NewReader(data))
	d.UseNumber()
	if err := checkFields(d, reflect.TypeOf(cfg), "config"); err != nil {
		return nil, err
	}
	if err := cfg.validate(); err != nil {
		return nil, err
	}
	return &cfg, nil
}

// The typed decode has already checked the container and scalar types. Only
// schema paths and input offsets are reported, since reload errors are logged.
func checkFields(d *json.Decoder, schema reflect.Type, path string) error {
	token, err := d.Token()
	if err != nil {
		return fmt.Errorf("invalid JSON at byte %d", d.InputOffset())
	}
	if token == nil {
		return fmt.Errorf("%s is required", path)
	}

	switch schema.Kind() {
	case reflect.Struct, reflect.Map:
		if token != json.Delim('{') {
			return fmt.Errorf("%s must be an object", path)
		}
		if err := checkMembers(d, schema, path); err != nil {
			return err
		}
	case reflect.Slice:
		if token != json.Delim('[') {
			return fmt.Errorf("%s must be an array", path)
		}
		for i := 0; d.More(); i++ {
			if err := checkFields(d, schema.Elem(), fmt.Sprintf("%s[%d]", path, i)); err != nil {
				return err
			}
		}
	default:
		return nil
	}
	if _, err := d.Token(); err != nil { // Consume the closing delimiter.
		return fmt.Errorf("invalid JSON at byte %d", d.InputOffset())
	}
	return nil
}

func checkMembers(d *json.Decoder, schema reflect.Type, path string) error {
	var fields map[string]reflect.StructField
	if schema.Kind() == reflect.Struct {
		fields = make(map[string]reflect.StructField, schema.NumField())
		for i := 0; i < schema.NumField(); i++ {
			field := schema.Field(i)
			name, _, _ := strings.Cut(field.Tag.Get("json"), ",")
			fields[name] = field
		}
	}

	seen := make(map[string]bool)
	for d.More() {
		key, err := d.Token()
		name, ok := key.(string)
		if err != nil || !ok {
			return fmt.Errorf("invalid object key at byte %d", d.InputOffset())
		}
		if seen[name] {
			return fmt.Errorf("%s contains a duplicate key at byte %d", path, d.InputOffset())
		}
		seen[name] = true
		if fields == nil { // Dynamic map keys are never included in diagnostics.
			if schema.Key().Kind() == reflect.Int {
				// Reject aliases such as "01" before they can mask a duplicate grade.
				number, err := strconv.Atoi(name)
				if err != nil || strconv.Itoa(number) != name {
					return fmt.Errorf("%s requires canonical integer keys", path)
				}
			}
			if err := checkFields(d, schema.Elem(), path+"[]"); err != nil {
				return err
			}
			continue
		}
		field, known := fields[name]
		if !known {
			return fmt.Errorf("%s contains an unknown field at byte %d", path, d.InputOffset())
		}
		if err := checkFields(d, field.Type, path+"."+name); err != nil {
			return err
		}
	}
	for name, field := range fields {
		_, option, _ := strings.Cut(field.Tag.Get("json"), ",")
		if !seen[name] && option != "omitempty" {
			return fmt.Errorf("%s.%s is required", path, name)
		}
	}
	return nil
}
