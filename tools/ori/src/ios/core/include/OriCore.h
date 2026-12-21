#include <stdint.h>

char *ori_sync(const char *request);
char *ori_scan(const char *request);
char *ori_changes(const char *request);
void ori_cancel_sync(void);
uint64_t ori_sync_answered(void);
char *ori_sync_progress(void);
void ori_free(char *text);
