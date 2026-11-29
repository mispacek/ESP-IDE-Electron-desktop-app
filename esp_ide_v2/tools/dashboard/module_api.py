"""Source fragment appended by build_module.py; not a standalone module."""


class Dashboard(Runtime):
    """Bind named application globals once; call update() in the main loop.

    points: (name, kind, direction), kinds i/f/b/s, directions in/out/inout.
    schema: uint32 shared with the dashboard configuration.
    An optional transport supplies nonblocking read_byte() and try_write().
    """

    def __init__(self, namespace, points, schema, period_ms=100, transport=None,
                 clock=None, timing=False, ticket=None):
        if not isinstance(namespace, dict) or not 1 <= len(points) <= MAX_POINTS:
            raise ValueError("bindings")
        names, kinds, writable = [], [], []
        for name, kind, direction in points:
            if not isinstance(name, str) or name not in namespace or name in names:
                raise ValueError("variable binding")
            if kind not in ("i", "f", "b", "s") or direction not in ("in", "out", "inout"):
                raise ValueError("point configuration")
            names.append(name)
            kinds.append(kind)
            writable.append(direction != "out")
        if ticket is None:
            import os
            ticket = int.from_bytes(os.urandom(4), "little")
        self.namespace, self.names = namespace, tuple(names)
        self.values = [namespace[name] for name in names]
        self.closed = False
        super().__init__(globals(), transport if transport is not None else Stdio(),
                         schema, ticket, kinds, writable, self.values,
                         period_ms=period_ms, clock=clock, timing=timing,
                         capture=self._capture)

    def _capture(self, values):
        for index in range(len(self.names)):
            values[index] = self.namespace[self.names[index]]

    def update(self):
        if self.closed:
            return None
        change = self.tick(self.values)
        if change is not None:
            self.namespace[self.names[change[0]]] = change[1]
        return change

    def close(self):
        # This module never takes ownership of the REPL streams or radios.
        self.closed = True
        self.enabled = False
        self.pending = self.control = self.message = None
