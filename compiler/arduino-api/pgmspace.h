// Program-memory helpers. In the simulator, "program memory" is ordinary memory.
#pragma once
#include <stdint.h>
#include <string.h>

#ifndef PROGMEM
#define PROGMEM
#endif
#ifndef PSTR
#define PSTR(text) (text)
#endif
#define PGM_P const char*
#define PGM_VOID_P const void*
typedef char prog_char;
typedef uint8_t prog_uchar;

#define pgm_read_byte(addr) (*(const uint8_t*)(addr))
#define pgm_read_byte_near(addr) pgm_read_byte(addr)
#define pgm_read_byte_far(addr) pgm_read_byte(addr)
#define pgm_read_word(addr) (*(const uint16_t*)(addr))
#define pgm_read_word_near(addr) pgm_read_word(addr)
#define pgm_read_dword(addr) (*(const uint32_t*)(addr))
#define pgm_read_dword_near(addr) pgm_read_dword(addr)
#define pgm_read_float(addr) (*(const float*)(addr))
#define pgm_read_ptr(addr) (*(void* const*)(addr))
#define pgm_read_pointer(addr) pgm_read_ptr(addr)

#define memcpy_P memcpy
#define memcmp_P memcmp
#define strcpy_P strcpy
#define strncpy_P strncpy
#define strcmp_P strcmp
#define strncmp_P strncmp
#define strlen_P strlen
#define strcat_P strcat
#define sprintf_P sprintf
#define snprintf_P snprintf
