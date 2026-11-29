"""RAM-only MicroPython checks; run_checks receives the loaded codec namespace."""


def run_checks(api, vectors):
    import gc

    def require(condition, label):
        if not condition:
            raise AssertionError(label)
        print("PASS " + label)

    gc.collect()
    print("DASHBOARD_PROTOCOL_CHECK_START v=" + str(api["VERSION"]))
    crc8, frame, unframe = api["crc8"], api["frame"], api["unframe"]
    hello, read, write = api["hello"], api["read"], api["write"]
    snapshot, response = api["snapshot"], api["response"]
    encode_value, decode_value = api["encode_value"], api["decode_value"]
    Device, Decoder = api["ReferenceDevice"], api["Decoder"]
    text = chr(0x17D) + "lu" + chr(0x165) + "ou" + chr(0x10D) + "k" + chr(0xFD)
    kinds = ("i", "f", "b", "s")
    values = (42, 0.125, True, text)
    ticket, schema = 0x12345678, 0xA1B2C3D4
    actual = {
        "hello": hello(schema), "info": api["info"](schema, ticket), "read": read(ticket),
        "write_int": write(ticket, 0, "i", 42), "write_float": write(ticket, 1, "f", 0.125),
        "write_bool": write(ticket, 2, "b", True), "write_text": write(ticket, 3, "s", text),
        "write_empty": write(ticket, 3, "s", ""),
        "snapshot": snapshot(ticket, kinds, values), "error": api["error"](ticket, "T"),
    }
    require(crc8(b"123456789") == 0xF4, "crc_reference")
    require(all(actual[key] == vectors[key] for key in actual if key not in ("write_float", "snapshot")), "shared_python_javascript_vectors")
    require(decode_value("f", unframe(vectors["write_float"])[1][11:]) == 0.125 and response(vectors["snapshot"], kinds)["values"] == list(values), "float64_host_vectors_on_native_target")
    require(response(actual["snapshot"], kinds)["values"] == list(values), "all_point_types")
    for number in (-2147483648, 2147483647):
        require(decode_value("i", encode_value("i", number)) == number, "int32_" + str(number))
    number = 1.2345678901234567
    require(decode_value("f", encode_value("f", number)) == number, "native_float_roundtrip")
    print("NATIVE_FLOAT_TOKEN " + encode_value("f", number).decode())
    long_text = chr(0x1F600) * 64
    require(len(encode_value("s", long_text)) == 344 and decode_value("s", encode_value("s", long_text)) == long_text, "unicode_64_scalars_256_bytes")
    require(decode_value("s", encode_value("s", "")) == "", "empty_string")
    require(decode_value("s", encode_value("s", chr(0xFEFF) + "BOM")) == chr(0xFEFF) + "BOM", "utf8_bom_preserved")

    rejected = 0
    for token in (b"wK8=", b"7aCA", b"9JCAgA==", b"8J8=", b"Zh=="):
        try:
            decode_value("s", token)
        except ValueError:
            rejected += 1
    require(rejected == 5, "invalid_utf8_and_base64_rejected")
    decoder = Decoder(64)
    found = []
    for byte in b"print without LF~?partial" + actual["read"] + actual["read"].replace(b"\n", b"\r\n"):
        item = decoder.push(byte)
        if item is not None:
            found.append(item)
    require(found == [unframe(actual["read"])] * 2, "byte_stream_noise_resync_crlf")
    del decoder, found, actual
    gc.collect()
    print("RAM_BEFORE_MIXED_FRAME " + str(gc.mem_free()))
    # Expected dashboard: ten graph values, three integers, flag and one text.
    mixed_kinds = ("f",) * 10 + ("i",) * 3 + ("b", "s")
    mixed_values = (0.125,) * 10 + (42,) * 3 + (True, long_text)
    maximum = snapshot(ticket, mixed_kinds, mixed_values)
    # Production buffers follow the configured schema, not 32 maximal strings.
    capacity = 15 + 4 * ((10 * 8 + 3 * 4 + 1 + 2) // 3) + 1 + 344
    decoder = Decoder(capacity)
    found = None
    for byte in maximum:
        item = decoder.push(byte)
        if item is not None:
            found = item
    require(found is not None and found[0] == b"!" and response(maximum, mixed_kinds)["values"] == list(mixed_values), "mixed_15_points_one_maximum_text")
    print("MIXED_FRAME_BYTES " + str(len(maximum)))
    print("MIXED_DECODER_CAPACITY " + str(capacity))
    del decoder, maximum, found, item
    gc.collect()
    print("RAM_AFTER_MIXED_FRAME_GC " + str(gc.mem_free()))

    server = Device(schema, ticket, ("b",), (True,), (False,))
    server.accept(hello(schema))
    request = write(ticket, 0, "b", True)
    reply = server.accept(request)
    server.values[0] = False
    require(server.accept(request) == reply and server.values == [False], "lost_ack_no_second_action")
    require(response(server.accept(read(server.ticket)), ("b",))["values"] == [False], "program_reset_visible")
    fresh = Device(schema, ticket + 100, ("b",), (True,), (False,))
    fresh.accept(hello(schema))
    require(response(fresh.accept(request), ())["code"] == "Q" and fresh.values == [False], "previous_run_ticket_rejected")
    print("DASHBOARD_PROTOCOL_CHECK_END")
