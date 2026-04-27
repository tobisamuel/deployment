import { Card, CardContent, CardHeader } from "#/components/ui/card";
import { Skeleton } from "#/components/ui/skeleton";

export const DeploymentListSkeleton = () => (
  <div className="flex flex-col gap-4">
    <Skeleton className="h-6 w-40" />
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {["a", "b", "c"].map((key) => (
        <Card key={key}>
          <CardHeader>
            <Skeleton className="h-5 w-32" />
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </CardContent>
        </Card>
      ))}
    </div>
  </div>
);
