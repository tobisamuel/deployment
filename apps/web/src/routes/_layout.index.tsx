import { useNavigate, createFileRoute } from "@tanstack/react-router";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { RocketIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Spinner } from "#/components/ui/spinner";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "#/components/ui/empty";
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip";
import { deleteDeployment, redeployDeployment, deploymentsQueryOptions } from "#/api/deployments";
import type { Deployment } from "#/api/deployments";

import { DeploymentListSkeleton } from "#/components/deployment-list-skeleton";
import { formatTimeAgo } from "#/lib/utils";

const statusVariant: Record<
  Deployment["status"],
  "default" | "secondary" | "destructive" | "outline"
> = {
  building: "outline",
  deploying: "outline",
  failed: "destructive",
  pending: "secondary",
  running: "default",
};

const IndexPage = () => {
  const { data } = useSuspenseQuery({
    ...deploymentsQueryOptions,
    refetchInterval: 5000,
  });
  const navigate = useNavigate();
  const queryClient = useQueryClient();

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
      toast.success("Deployment deleted");
    },
  });

  if (data.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <RocketIcon />
          </EmptyMedia>
          <EmptyTitle>No deployments yet</EmptyTitle>
          <EmptyDescription>Create one above to get started.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <h2 className="font-heading text-lg font-semibold">Deployments ({data.length})</h2>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {data.map((deployment) => (
          <Card
            className="cursor-pointer transition-colors hover:border-ring"
            key={deployment.id}
            onClick={() =>
              navigate({ params: { deploymentId: deployment.id }, to: "/$deploymentId" })
            }
          >
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <CardTitle className="font-mono text-sm">{deployment.id.slice(0, 8)}</CardTitle>
                  </TooltipTrigger>
                  <TooltipContent>{deployment.id}</TooltipContent>
                </Tooltip>
                <Badge variant={statusVariant[deployment.status]}>{deployment.status}</Badge>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              <div className="text-muted-foreground text-xs">
                <span className="font-medium text-foreground">{deployment.sourceType}</span>
                {" — "}
                <span className="font-mono">
                  {deployment.sourceType === "git"
                    ? deployment.sourceRef.replace(/^https?:\/\/[^/]+/u, "")
                    : deployment.sourceRef.slice(0, 16)}
                </span>
              </div>

              {deployment.imageTag && (
                <div className="text-xs">
                  <span className="text-muted-foreground">image: </span>
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                    {deployment.imageTag}
                  </code>
                </div>
              )}

              {deployment.url && (
                <div className="text-xs">
                  <span className="text-muted-foreground">url: </span>
                  <a
                    className="text-primary hover:underline"
                    href={deployment.url}
                    onClick={(e) => e.stopPropagation()}
                    rel="noopener"
                    target="_blank"
                  >
                    {deployment.url}
                  </a>
                </div>
              )}

              {deployment.error && (
                <div className="text-xs text-destructive">{deployment.error}</div>
              )}

              <div className="flex items-center justify-between pt-2">
                <span className="text-muted-foreground text-xs">
                  {formatTimeAgo(deployment.createdAt)}
                </span>
                <div className="flex gap-1">
                  <Button
                    disabled={redeployMutation.isPending}
                    onClick={(e) => {
                      e.stopPropagation();
                      redeployMutation.mutate(deployment.id);
                    }}
                    size="xs"
                    variant="ghost"
                  >
                    <Spinner
                      data-icon="inline-start"
                      className={redeployMutation.isPending ? undefined : "hidden"}
                    />
                    Redeploy
                  </Button>
                  <Button
                    disabled={deleteMutation.isPending}
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteMutation.mutate(deployment.id);
                    }}
                    size="xs"
                    variant="ghost"
                  >
                    <Spinner
                      data-icon="inline-start"
                      className={deleteMutation.isPending ? undefined : "hidden"}
                    />
                    Delete
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
};

export const Route = createFileRoute("/_layout/")({
  component: IndexPage,
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(deploymentsQueryOptions),
  pendingComponent: DeploymentListSkeleton,
});
