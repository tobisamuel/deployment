import { createFileRoute, Outlet } from "@tanstack/react-router";
import { Separator } from "#/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "#/components/ui/tabs";
import { GitDeploymentForm } from "#/components/git-deployment-form";
import { UploadDeploymentForm } from "#/components/upload-deployment-form";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";

const LayoutComponent = () => (
  <div className="min-h-screen bg-background">
    <header className="border-b border-border px-8 py-4">
      <h1 className="font-heading text-xl font-bold tracking-tight">Deployment Pipeline</h1>
    </header>

    <main className="p-8">
      <div className="flex flex-col gap-8">
        <Card>
          <CardHeader>
            <CardTitle className="font-heading text-lg">New Deployment</CardTitle>
          </CardHeader>

          <CardContent>
            <Tabs defaultValue="git">
              <TabsList className="mb-4">
                <TabsTrigger value="git">Git Repository</TabsTrigger>
                <TabsTrigger value="upload">Upload Project</TabsTrigger>
              </TabsList>

              <TabsContent value="git">
                <GitDeploymentForm />
              </TabsContent>

              <TabsContent value="upload">
                <UploadDeploymentForm />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>

        <Separator />

        <Outlet />
      </div>
    </main>
  </div>
);

export const Route = createFileRoute("/_layout")({
  component: LayoutComponent,
});
