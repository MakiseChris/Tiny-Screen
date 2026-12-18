.section .irom0.text.atlas,"a",@progbits
.balign 4
.global tinyAtlas
tinyAtlas:
.incbin "src/atlas.bin"
.balign 4
// atlas sha256 b0a7eec750f0acc5cfaf846f4787b57025c127e25c39522f659dd5867c96ff44
