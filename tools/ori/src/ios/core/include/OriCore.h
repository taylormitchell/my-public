#include <stdint.h>

char *ori_sync(const char *request);
char *ori_scan(const char *request);
char *ori_changes(const char *request);
void ori_cancel_sync(void);
uint64_t ori_sync_answered(void);
char *ori_sync_progress(void);
void ori_free(char *text);

// A page drawn by Rune from a script (`src/rune_page.rs`).
typedef void (*ori_rune_send)(uint64_t page, uint64_t call, const char *kind, const char *body);
void *ori_rune_view(uint64_t page, const char *query, ori_rune_send send);
void ori_rune_load(uint64_t page, const char *sources);
void ori_rune_search(uint64_t page, const char *words);
void ori_rune_answer(uint64_t page, uint64_t call, const char *value, const char *error);
void ori_rune_image(uint64_t page, const char *key, uint32_t width, uint32_t height, const uint8_t *rgba);
void ori_rune_close(uint64_t page);
void rune_ios_view_pause(void *view);
void rune_ios_view_resume(void *view);
void rune_ios_view_memory_warning(void *view);
void rune_ios_view_scroll_to_top(void *view);
