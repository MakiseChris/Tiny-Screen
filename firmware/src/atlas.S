.section .irom0.text.atlas,"a",@progbits
.balign 4
.global tinyAtlas
tinyAtlas:
.incbin "src/atlas.bin",0,65978
.incbin "src/atlas.bin",460258
.balign 4
// atlas sha256 9447fe34bba3098e2ea54e011a7a1e92227acf0e1e441223967510176caac305
