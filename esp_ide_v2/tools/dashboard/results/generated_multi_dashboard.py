import utime

global output_b, dashboard_bus, dashboard_setup, dashboard_update_1, dashboard_change2
global output_a, dashboard_bus, dashboard_setup, dashboard_update_0, dashboard_change
output_a = None
output_b = None

dashboard_bus = None

def dashboard_setup():
  global dashboard_bus
  if dashboard_bus is None:
    from espide_dashboard import Bus
    dashboard_bus = Bus(((2243927252, 50, (('s0', 'i', 'inout'), ('s1', 'i', 'out'),)), (1212266251, 50, (('s0', 'i', 'inout'), ('s1', 'i', 'out'),)),))
  return dashboard_bus

def dashboard_update_0(_v0, _v1):
  d = dashboard_bus.channels[0]
  d.namespace['s0'] = _v0
  d.namespace['s1'] = _v1
  return dashboard_bus.publish(0)

def dashboard_update_1(_v0, _v1):
  d = dashboard_bus.channels[1]
  d.namespace['s0'] = _v0
  d.namespace['s1'] = _v1
  return dashboard_bus.publish(1)


# --- code that runs once ---
output_a = 10
output_b = 20
global reads_a, reads_b
reads_a = reads_b = 0
def read_a():
 global reads_a
 reads_a += 1
 return reads_a
def read_b():
 global reads_b
 reads_b += 1
 return reads_b

while True:
  utime.sleep_ms(0)
  dashboard_setup()
  dashboard_bus.poll()
  if dashboard_bus.active == 0:
    dashboard_change = dashboard_update_0(output_a, read_a())
  else:
    dashboard_change = dashboard_bus.take(0)
  if dashboard_change is not None:
    if dashboard_change[0] == 0:
      output_a = dashboard_change[1]
  dashboard_setup()
  dashboard_bus.poll()
  if dashboard_bus.active == 1:
    dashboard_change2 = dashboard_update_1(output_b, read_b())
  else:
    dashboard_change2 = dashboard_bus.take(1)
  if dashboard_change2 is not None:
    if dashboard_change2[0] == 0:
      output_b = dashboard_change2[1]
