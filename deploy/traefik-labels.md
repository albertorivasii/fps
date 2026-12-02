# Traefik labels

Traefik (v2/v3) passes WebSocket upgrades through by default. A plain router and service are all you need. Use the shared-network setup from the bottom of `docker-compose.yml`: remove `ports:` and join the network Traefik watches. Then add these labels to the `game` service:

```yaml
    networks: [proxy]
    labels:
      - traefik.enable=true
      - traefik.docker.network=proxy
      - traefik.http.routers.game.rule=Host(`game.domain.com`)
      - traefik.http.routers.game.entrypoints=websecure
      - traefik.http.routers.game.tls.certresolver=letsencrypt
      - traefik.http.services.game.loadbalancer.server.port=8080
```

Rename `proxy`, `websecure`, and `letsencrypt` to match the network, entrypoint, and cert resolver in your Traefik config.
