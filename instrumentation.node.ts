import { getGatewayToken } from "@/lib/gateway-auth";
import { installModelFetchRouter } from "@/lib/model-http-transport";

// Must precede extension loading so fetch-wrapping extensions stay above it.
installModelFetchRouter();
getGatewayToken({ report: true });
