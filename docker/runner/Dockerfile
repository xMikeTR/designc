# The designc selfcheck image: Node 22 (pinned by digest) plus python3 + PyYAML for the Python gate,
# plus the .NET 8 SDK and the P tool (3.1.0) for the behaviour stage (`p compile` + `p check` on sample-registry/behaviour).
# Nothing is installed from the project here; `npm ci --ignore-scripts` runs at selfcheck time.

# The .NET 8 SDK is copied from Microsoft's official image, pinned by digest (same Debian 12 base as node:22), instead of
# a download script run at build time. P 3.1.0 needs the 8.0 runtime; the SDK is needed because `p compile` runs `dotnet build`.
FROM mcr.microsoft.com/dotnet/sdk@sha256:1b955f179b02df4f0eb5fadedaa898cbe44d620a64aab52eec72c8e91d1355b5 AS dotnet

FROM node@sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-yaml git ca-certificates libicu72 libssl3 zlib1g \
    && rm -rf /var/lib/apt/lists/*
COPY --from=dotnet /usr/share/dotnet /usr/share/dotnet

# The selfcheck container runs as the host user, with HOME on a tmpfs and --network none after restore, so everything P
# needs is installed and warmed here, under /opt (world readable), never under $HOME.
#   DOTNET_ROOT / PATH: dotnet, and P (a global dotnet tool, installed with --tool-path so it is not in a home directory).
#   The warm-up below runs one compile and one check, so anything P fetches or unpacks on first use is already here (P's own
#   build uses the SDK's bundled packs and the tool's own assemblies: no NuGet cache is created, checked after the build).
#   DOTNET_CLI_HOME: first-run files go to the writable tmpfs; telemetry and the welcome banner are off.
ENV DOTNET_ROOT=/usr/share/dotnet \
    DOTNET_CLI_HOME=/tmp/home \
    DOTNET_NOLOGO=1 \
    DOTNET_CLI_TELEMETRY_OPTOUT=1 \
    DOTNET_SKIP_FIRST_TIME_EXPERIENCE=1 \
    DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1 \
    PATH=/opt/p:/usr/share/dotnet:$PATH
RUN ln -s /usr/share/dotnet/dotnet /usr/local/bin/dotnet \
    && dotnet tool install P --version 3.1.0 --tool-path /opt/p \
    && mkdir -p /tmp/warm && cd /tmp/warm \
    && printf 'event e;\nmachine M { start state S { entry { announce e; } } }\ntest tc [main = M]: { M };\n' > w.p \
    && printf '<Project><ProjectName>Warm</ProjectName><InputFiles><PFile>./w.p</PFile></InputFiles><OutputDir>./PGenerated</OutputDir></Project>' > Warm.pproj \
    && HOME=/tmp/home p compile && HOME=/tmp/home p check -tc tc \
    && cd / && rm -rf /tmp/warm /tmp/home \
    && chmod -R a+rX /opt/p /usr/share/dotnet
