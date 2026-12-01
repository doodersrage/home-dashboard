# Cameras on another network (MikroTik)

| Device | What it needs |
|---|---|
| Nest doorbell | Its video comes through Google, so start with **no router changes**. The recorder needs outbound internet access and DNS. |
| Reolink on the recorder's network | Nothing. This traffic doesn't normally pass through the router's firewall. |
| Reolink on another network | A route in both directions, plus permission for the recorder to reach the camera. |

The examples use 192.168.10.0/24 for the recorder's network and 192.168.20.0/24 for the cameras. Replace them
with your own. A failed ping or trace doesn't prove that a device is unreachable, because some devices and
firewalls ignore these checks.

## 1. Look first

These commands don't change anything:

```routeros
/ip address print
/ip route print where dst-address~"192.168"
/interface vlan print
/ip firewall filter print where chain=forward
/ip firewall nat print
```

- **If this router has an address on both networks,** it already has the routes. Don't add a static route.
  The firewall is the next thing to check.
- **If 192.168.20.0/24 is behind another router,** this router needs a route through it, and that router
  needs a route back. If it uses NAT or is a guest network, it may block this traffic.
- Wi-Fi client isolation or a camera without the right gateway can also block the connection.
- There should be a forward rule that accepts `established,related` traffic **above** any drop rules.
  Otherwise, the camera's replies may be blocked.

## 2. Add a narrow rule, if the firewall is blocking it

Back up first with `/export file=before-cameras`. Then press **Ctrl+X** in the terminal to turn on Safe Mode,
which undoes your changes if you lose the connection.

Replace the example addresses with the recorder's and each Reolink's fixed IP address:

```routeros
/ip firewall address-list add list=reolink-cameras address=192.168.20.101
/ip firewall filter add chain=forward action=accept protocol=tcp \
    src-address=192.168.10.50 dst-address-list=reolink-cameras dst-port=80,554 \
    comment="Recorder to Reolink cameras" disabled=yes
/ip firewall filter print where chain=forward
```

Port 80 is for HTTP video and 554 is for RTSP. Remove whichever one you don't use.

The rule starts out disabled and at the end of the list. Move it **above** the drop rule that blocks this
traffic, but below the `established,related` rule. `print` shows the rule numbers:

```routeros
/ip firewall filter move [find comment="Recorder to Reolink cameras"] destination=DROP_RULE_NUMBER
/ip firewall filter enable [find comment="Recorder to Reolink cameras"]
```

Only the recorder can start these connections. Don't add a rule that lets the camera network connect to your
main network, and don't add port forwarding.

## 3. Test from the recorder

```sh
nc -vz -w 3 192.168.20.101 80    # or 554 for RTSP
```

If it connects, press **Ctrl+X** again to keep the changes. If it times out, see whether the rule's packet
count goes up:

```routeros
/ip firewall filter print stats where comment="Recorder to Reolink cameras"
```

- **It goes up:** the rule matches. Check the camera's settings, its gateway and Wi-Fi isolation.
- **It stays at 0:** check the routes, the addresses and the rule order.

"Connection refused" usually means the camera was reached, but that port is turned off. A firewall that
rejects traffic can cause the same error.

To undo it, run this, then remove the address list entries you added:

```routeros
/ip firewall filter remove [find comment="Recorder to Reolink cameras"]
```
