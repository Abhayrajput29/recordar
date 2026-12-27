import { defineRailway, project, service } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "recordar-api";
export default defineRailway(() => {
  const recordarApi = service("recordar-api", {
    build: { buildEnvironment: "V3", builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    healthcheck: "/health/live",
    healthcheckTimeout: 60,
    replicas: { "ams": 1 },
  });

  return project("recordar", {
    variables: { managed: false },
    resources: [recordarApi],
  });
});
