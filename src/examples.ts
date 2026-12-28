const examples = {
  numerals: `[ #u8 42 #f64 3.14159265358979323846
  swap >f64 * >u16 #u16 3 /% ] eval`,
  factorial: `{ u64-factorial ( #u64 1
                  [ over #u64 1 > ]
                  [ over * swap #u64 1 - swap ] while
                  swap drop ) }
enter
  #u64 20 u64-factorial
leave`,
  fibonacci: `def u64-fib ( dup #u64 1 >
              [ dup dup
                #u64 1 - u64-fib
                swap
                #u64 2 - u64-fib
                + swap drop ] when )
#u64 25 u64-fib`,
  prng: `locally ( def xorshift64* ( dup #u64 0 = [ drop #u64 1 ] when
                            dup #u8 12 << |
                            dup #u8 25 >> |
                            dup #u8 27 << |
                            #u64 2685821657736338717 * )
          #u64 0 #u8 0 [ dup #u8 10 < ] [ over xorshift64* swap #u8 1 + ] while ) drop`,
  // dynamic: `[ { hello 'world } swap #u get-or dup undef? ! [ halt ] when ] >immediate enter hello leave`,
  rule90: `#c "Rule 90 grows a Sierpiński triangle. Try seed 5 or rule 110."
#c seed #u64 1   #c rows #u8 16
[ #u64 90 swap >> #u64 1 & ]
'/automaton.stor fetch 'body get stor> eval`,
  rule30: `#c "Rule 30 uses the same renderer, with the rule itself fetched as CBOR."
#c "Decode a CBOR array of small unsigned integers and tag-6 instructions."
{ byte ( dup size #i32 0 = [ "truncated CBOR" fault ] when lpop )
  uint ( dup #u8 24 > [ "unsupported CBOR value" fault ] when
         dup #u8 24 = [ drop byte ] when )
  item ( byte dup #u8 198 =
         [ drop byte uint >immediate ] [ uint >u64 ] if )
  cbor> ( >vec byte #u8 128 - uint >i32 swap [ ] swap
          #c "Stack holds length, decoded items, unread bytes."
          [ dup size #i32 0 > ] [ item rot swap rpush swap ] while
          drop swap over size = ! [ "invalid CBOR array length" fault ] when ) }
enter
  #c seed #u64 1   #c rows #u8 16
  #c "The binary program decodes to [ #u64 30 swap >> #u64 1 & ]."
  { 'url '/rule30.cbor 'headers { 'accept 'application/cbor+form } }
  fetch 'body get cbor>
  '/automaton.stor fetch 'body get stor> eval
leave`,
};

export default examples;
