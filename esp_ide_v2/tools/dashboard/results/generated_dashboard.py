import utime

global counter, class2, enabled, message, dashboard_state, dashboard_update, dashboard_change
counter = None
class2 = None
enabled = None
message = None

dashboard_state = None

def dashboard_update(_v0, _v1, _v2, _v3):
  global dashboard_state
  if dashboard_state is None:
    from espide_dashboard import Dashboard
    dashboard_state = Dashboard({'s0': _v0, 's1': _v1, 's2': _v2, 's3': _v3}, (('s0', 'i', 'out'), ('s1', 'f', 'inout'), ('s2', 'b', 'inout'), ('s3', 's', 'inout'),), schema=3091970531, period_ms=50)
  else:
    dashboard_state.namespace['s0'] = _v0
    dashboard_state.namespace['s1'] = _v1
    dashboard_state.namespace['s2'] = _v2
    dashboard_state.namespace['s3'] = _v3
  return dashboard_state.update()


# --- code that runs once ---
counter = 0
class2 = 0.5
enabled = True
message = "Ready"

while True:
  utime.sleep_ms(0)
  counter = counter + 1
  dashboard_change = dashboard_update(counter, class2, enabled, message)
  if dashboard_change is not None:
    if dashboard_change[0] == 1:
      class2 = dashboard_change[1]
    elif dashboard_change[0] == 2:
      enabled = dashboard_change[1]
    elif dashboard_change[0] == 3:
      message = dashboard_change[1]
