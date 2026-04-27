import { createFileRoute, getRouteApi, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  deleteDeployment,
  deploymentLogsQueryOptions,
  deploymentQueryOptions,
  redeployDeployment,
} from "#/api/deployments";

import { DeploymentDetailSkeleton } from "#/components/deployment-detail-skeleton";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { Separator } from "#/components/ui/separator";
import { Spinner } from "#/components/ui/spinner";

const routeApi = getRouteApi("/_layout/$deploymentId");

const statusVariant = {
  building: "outline" as const,
  deploying: "outline" as const,
  failed: "destructive" as const,
  pending: "secondary" as const,
  running: "default" as const,
};

const DeploymentDetailPage = () => {
  const { deploymentId } = routeApi.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data } = useSuspenseQuery({
    ...deploymentQueryOptions(deploymentId),
    refetchInterval: (query) => {
      const status = query.state.data?.deployment?.status;
      return status === "running" || status === "failed" ? false : 3000;
    },
  });

  const deployment = data?.deployment;

  const {
    data: logs = [],
    error: logsError,
    isFetching: isConnected,
    refetch: reconnect,
  } = useQuery(deploymentLogsQueryOptions(deploymentId));

  const redeployMutation = useMutation({
    mutationFn: redeployDeployment,
    onError: () => toast.error("Failed to redeploy"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["deployments"] });
      toast.success("Redeployment started");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteDeployment,
    onError: () => toast.error("Failed to delete deployment"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["deployments"] });
      navigate({ to: "/" });
      toast.success("Deployment deleted");
    },
  });

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button onClick={() => navigate({ to: "/" })} size="sm" variant="ghost">
            ← Back
          </Button>
          <h2 className="font-heading text-lg font-semibold">
            Deployment <code className="text-muted-foreground">{deploymentId.slice(0, 8)}</code>
          </h2>
          {deployment && (
            <Badge variant={statusVariant[deployment.status]}>{deployment.status}</Badge>
          )}
        </div>

        {deployment && (
          <div className="flex gap-2">
            <Button
              disabled={redeployMutation.isPending}
              onClick={() => redeployMutation.mutate(deploymentId)}
              size="sm"
              variant="outline"
            >
              <Spinner
                data-icon="inline-start"
                className={redeployMutation.isPending ? undefined : "hidden"}
              />
              Redeploy
            </Button>
            <Button
              disabled={deleteMutation.isPending}
              onClick={() => deleteMutation.mutate(deploymentId)}
              size="sm"
              variant="destructive"
            >
              <Spinner
                data-icon="inline-start"
                className={deleteMutation.isPending ? undefined : "hidden"}
              />
              Delete
            </Button>
          </div>
        )}
      </div>

      {deployment && (
        <Card>
          <CardHeader>
            <CardTitle className="font-heading text-base">Details</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-x-8 gap-y-3 text-sm">
            <div>
              <p className="text-muted-foreground text-xs">Source</p>
              <p className="font-mono text-xs">
                {deployment.sourceType}: {deployment.sourceRef}
              </p>
            </div>

            {deployment.imageTag && (
              <div>
                <p className="text-muted-foreground text-xs">Image Tag</p>
                <p className="font-mono text-xs">{deployment.imageTag}</p>
              </div>
            )}

            {deployment.url && (
              <div>
                <p className="text-muted-foreground text-xs">Live URL</p>
                <a
                  className="text-primary text-xs hover:underline"
                  href={deployment.url}
                  rel="noopener"
                  target="_blank"
                >
                  {deployment.url}
                </a>
              </div>
            )}

            {deployment.containerId && (
              <div>
                <p className="text-muted-foreground text-xs">Container</p>
                <p className="font-mono text-xs">{deployment.containerId.slice(0, 12)}</p>
              </div>
            )}

            {deployment.error && (
              <div className="col-span-2">
                <p className="text-muted-foreground text-xs">Error</p>
                <p className="text-xs text-destructive">{deployment.error}</p>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Separator />

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="font-heading text-sm font-semibold">Build Logs</h3>
          <div className="flex items-center gap-2">
            {isConnected ? (
              <span className="flex items-center gap-1.5 text-xs text-green-600">
                <span className="size-1.5 rounded-full bg-green-600" />
                Connected
              </span>
            ) : (
              <button
                className="flex items-center gap-1.5 text-xs text-destructive hover:underline"
                onClick={() => reconnect()}
                type="button"
              >
                <span className="size-1.5 rounded-full bg-destructive" />
                {logsError?.message ?? "Disconnected"} — reconnect
              </button>
            )}
          </div>
        </div>

        <div className="h-72 w-full overflow-y-auto rounded-md border bg-muted/50">
          <div className="p-3 font-mono text-xs leading-relaxed">
            {logs.length === 0 ? (
              <p className="text-muted-foreground">Waiting for logs...</p>
            ) : (
              logs.map((entry) => (
                <div className="flex gap-2" key={`${entry.seq}-${entry.ts}`}>
                  <span className="shrink-0 text-muted-foreground">
                    {new Date(entry.ts).toLocaleTimeString()}
                  </span>
                  <span
                    className={entry.stream === "app" ? "text-muted-foreground" : "text-foreground"}
                  >
                    {entry.line}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const Route = createFileRoute("/_layout/$deploymentId")({
  component: DeploymentDetailPage,
  loader: ({ context: { queryClient }, params: { deploymentId } }) =>
    queryClient.ensureQueryData(deploymentQueryOptions(deploymentId)),
  pendingComponent: DeploymentDetailSkeleton,
});
