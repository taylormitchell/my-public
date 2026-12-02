- [ ] this should fold the two next subbullets only
  - [ ] 1
  - [ ] 2

- [ ] folding here should do nothing b/c there's no heading above or bullet above 

- [ ] folding here should fold bullet below only
  - [ ] bullet below

1. ordered parent should fold the nested child only
   1. ordered child

2. ordered leaf should do nothing

# Heading 1 (should fold up to heading 2)


## subheading 1 (should fold up to subheading 2)

stuff

## subheading 2 (should fold up to heading 2)

things

## fenced code block (opening fence should fold the whole block)

```lua
# not a heading inside code
- not a list inside code
```

after code block

# Heading 2

Heading 3 setext (should fold to Heading 4)
===========================================

setext body

Heading 4 setext
================

- setext child list should fold nested bullet only
  - nested bullet
